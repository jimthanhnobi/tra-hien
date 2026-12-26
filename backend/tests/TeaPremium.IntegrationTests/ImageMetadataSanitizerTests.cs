using System.Buffers.Binary;
using System.Text;
using TeaPremium.Application.Media;
using TeaPremium.Infrastructure.Media;

namespace TeaPremium.IntegrationTests;

/// <summary>Customer photos must lose GPS/device data without losing a single pixel, and still decode in ffmpeg.</summary>
public sealed class ImageMetadataSanitizerTests
{
    private const string Secret = "GPS-21.0285N-105.8542E";
    private static readonly FfmpegContentValidator Validator = new(new() { FfmpegPath = MediaContentTests.Ffmpeg, FfprobePath = MediaContentTests.Ffprobe });

    // Little-endian TIFF: orientation 6 (rotate 90) plus the text a phone would put next to it.
    private static byte[] Exif()
    {
        var text = Encoding.ASCII.GetBytes(Secret + "\0");
        using var stream = new MemoryStream();
        using var writer = new BinaryWriter(stream);
        writer.Write("II"u8); writer.Write((ushort)42); writer.Write(8u);
        writer.Write((ushort)2);
        writer.Write((ushort)0x010F); writer.Write((ushort)2); writer.Write((uint)text.Length); writer.Write(38u);
        writer.Write((ushort)0x0112); writer.Write((ushort)3); writer.Write(1u); writer.Write(6u);
        writer.Write(0u);
        writer.Write(text);
        return stream.ToArray();
    }

    private static byte[] With(string extension) => extension switch
    {
        "jpg" => Jpeg(),
        "png" => Png(),
        "webp" => WebP(),
        _ => Avif()
    };

    [Theory]
    [InlineData("jpg", "image/jpeg")]
    [InlineData("png", "image/png")]
    [InlineData("webp", "image/webp")]
    [InlineData("avif", "image/avif")]
    public async Task RemovesPersonalMetadataAndStaysDecodableAndDeterministic(string extension, string mime)
    {
        var source = With(extension);
        Assert.Contains(Secret, Encoding.Latin1.GetString(source), StringComparison.Ordinal);

        var clean = ImageMetadataSanitizer.Sanitize(new(source, mime));

        Assert.NotNull(clean);
        var text = Encoding.Latin1.GetString(clean.Bytes);
        Assert.DoesNotContain("GPS", text, StringComparison.Ordinal);
        Assert.DoesNotContain("xmpmeta", text, StringComparison.Ordinal);
        Assert.NotNull(await Validator.ValidateAsync(clean, default));
        Assert.Equal(clean.Bytes, ImageMetadataSanitizer.Sanitize(new(source, mime))!.Bytes);
        Assert.Equal(clean.Bytes, ImageMetadataSanitizer.Sanitize(clean)!.Bytes);
    }

    [Theory]
    [InlineData("jpg", "image/jpeg")]
    [InlineData("png", "image/png")]
    [InlineData("webp", "image/webp")]
    [InlineData("avif", "image/avif")]
    public async Task CleanFilesStayValidAndEveryTruncationIsRejectedWithoutThrowing(string extension, string mime)
    {
        var source = MediaContentTests.Bytes(extension);
        var clean = ImageMetadataSanitizer.Sanitize(new(source, mime));
        Assert.NotNull(clean);
        Assert.NotNull(await Validator.ValidateAsync(clean, default));

        for (var length = 0; length < source.Length; length++)
            Assert.Null(ImageMetadataSanitizer.Sanitize(new(source[..length], mime)));
        Assert.Null(ImageMetadataSanitizer.Sanitize(new(source, "image/gif")));
    }

    [Theory]
    [InlineData("jpg", "image/jpeg")]
    [InlineData("png", "image/png")]
    [InlineData("webp", "image/webp")]
    public void KeepsOnlyTheOrientationSoPhonePhotosAreNotShownSideways(string extension, string mime)
    {
        var clean = ImageMetadataSanitizer.Sanitize(new(With(extension), mime))!.Bytes;
        byte[] orientationSix = [0x4D, 0x4D, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
        Assert.True(clean.AsSpan().IndexOf(orientationSix) > 0);
    }

    [Theory]
    [InlineData(65_535, 4, 1)] // more extents than any photo has
    [InlineData(65_535, 0, 1)] // the same, in a table that takes no room for them
    [InlineData(1, 0, 1)] // "to the end of the file"
    [InlineData(4_000, 1_000, 1)] // the same bytes cleared again and again
    [InlineData(4_096, 0, 200_000)] // each table within the cap, repeated until the file is full
    public void AvifTableThatAsksForUnboundedWorkIsRejectedQuickly(int extentCount, int length, int tables)
    {
        var photo = HostileAvif(extentCount, length, tables);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        Assert.Null(ImageMetadataSanitizer.Sanitize(new(photo, "image/avif")));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(2), watch.Elapsed.ToString());
    }

    [Fact]
    public void AvifWithOneOrdinaryMetadataTableIsAcceptedButNotWithTwo()
    {
        Assert.NotNull(ImageMetadataSanitizer.Sanitize(new(HostileAvif(1, 100, 1), "image/avif")));
        Assert.Null(ImageMetadataSanitizer.Sanitize(new(HostileAvif(1, 100, 2), "image/avif")));
    }

    // One Exif item whose extents all point at the same place; offsets and lengths come from the base offset or a 2-byte field.
    private static byte[] HostileAvif(int extentCount, int length, int tables)
    {
        static byte[] Box(string type, byte[] data)
        {
            var size = new byte[4];
            BinaryPrimitives.WriteInt32BigEndian(size, data.Length + 8);
            return [.. size, .. Encoding.ASCII.GetBytes(type), .. data];
        }

        var table = new List<byte> { 0, 0, 0, 0, (byte)(length == 0 ? 0x00 : 0x02), 0, 0, 1, 0, 1, 0, 0, (byte)(extentCount >> 8), (byte)extentCount };
        if (length != 0)
        {
            for (var n = 0; n < extentCount; n++) table.AddRange([(byte)(length >> 8), (byte)length]);
        }

        var iloc = Box("iloc", [.. table]);
        byte[] infe = Box("infe", [2, 0, 0, 0, 0, 1, 0, 0, .. "Exif"u8, 0]);
        return
        [
            .. Box("ftyp", [.. "avif"u8, 0, 0, 0, 0, .. "avif"u8]),
            .. Box("meta", [0, 0, 0, 0, .. Box("iinf", [0, 0, 0, 0, 0, 1, .. infe]), .. Enumerable.Repeat(iloc, tables).SelectMany(x => x)]),
            .. Box("mdat", new byte[100_000])
        ];
    }

    [Fact]
    public void JpegKeepsColourProfileAndDropsWhateverFollowsTheImage()
    {
        var source = Jpeg();
        var clean = ImageMetadataSanitizer.Sanitize(new([.. source, .. "ftypmp42 motion clip"u8, 0xFF, 0xD9], "image/jpeg"))!.Bytes;
        Assert.Contains("ICC_PROFILE", Encoding.Latin1.GetString(clean), StringComparison.Ordinal);
        Assert.DoesNotContain("motion clip", Encoding.Latin1.GetString(clean), StringComparison.Ordinal);
        Assert.Equal(new byte[] { 0xFF, 0xD9 }, clean[^2..]);
    }

    private static byte[] Jpeg()
    {
        var source = MediaContentTests.Bytes("jpg");
        static byte[] Segment(byte marker, params byte[][] parts)
        {
            var data = parts.SelectMany(x => x).ToArray();
            return [0xFF, marker, (byte)((data.Length + 2) >> 8), (byte)(data.Length + 2), .. data];
        }

        return
        [
            0xFF, 0xD8,
            .. Segment(0xE1, "Exif\0\0"u8.ToArray(), Exif()),
            .. Segment(0xE1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>"u8.ToArray()),
            .. Segment(0xE2, "ICC_PROFILE\0"u8.ToArray(), [1, 1, 9, 9]),
            .. Segment(0xE2, "MPF\0GPS"u8.ToArray()),
            .. Segment(0xFE, "GPS comment"u8.ToArray()),
            .. source[2..]
        ];
    }

    private static byte[] Png()
    {
        var source = MediaContentTests.Bytes("png");
        static byte[] Chunk(string type, byte[] data)
        {
            byte[] body = [.. Encoding.ASCII.GetBytes(type), .. data];
            var crc = uint.MaxValue;
            foreach (var value in body)
            {
                crc ^= value;
                for (var bit = 0; bit < 8; bit++) crc = (crc & 1) != 0 ? 0xEDB88320u ^ (crc >> 1) : crc >> 1;
            }

            var result = new byte[body.Length + 8];
            BinaryPrimitives.WriteInt32BigEndian(result, data.Length);
            body.CopyTo(result, 4);
            BinaryPrimitives.WriteUInt32BigEndian(result.AsSpan(result.Length - 4), ~crc);
            return result;
        }

        const int afterHeader = 33;
        return [.. source[..afterHeader], .. Chunk("eXIf", Exif()), .. Chunk("tEXt", Encoding.ASCII.GetBytes("Comment\0" + Secret)), .. source[afterHeader..]];
    }

    private static byte[] WebP()
    {
        var image = MediaContentTests.Bytes("webp")[12..];
        static byte[] Chunk(string type, byte[] data)
        {
            var size = new byte[4];
            BinaryPrimitives.WriteInt32LittleEndian(size, data.Length);
            return [.. Encoding.ASCII.GetBytes(type), .. size, .. data, .. new byte[data.Length & 1]];
        }

        byte[] body = [.. "WEBP"u8, .. Chunk("VP8X", [0x0C, 0, 0, 0, 31, 0, 0, 23, 0, 0]), .. image, .. Chunk("EXIF", Exif()), .. Chunk("XMP ", "<x:xmpmeta>GPS"u8.ToArray())];
        var length = new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(length, body.Length);
        return [.. "RIFF"u8, .. length, .. body];
    }

    // The fixture has one item; add an Exif item the way encoders do: infe + iloc entry + bytes at the end of mdat.
    private static byte[] Avif()
    {
        var source = MediaContentTests.Bytes("avif");
        int Find(string type) => source.AsSpan().IndexOf(Encoding.ASCII.GetBytes(type)) - 4;
        int meta = Find("meta"), iloc = Find("iloc"), iinf = Find("iinf"), mdat = Find("mdat");
        byte[] infe = [0, 0, 0, 21, .. "infe"u8, 2, 0, 0, 0, 0, 2, 0, 0, .. "Exif"u8, 0];
        const int ilocEntry = 14;
        var shift = infe.Length + ilocEntry;
        byte[] payload = [0, 0, 0, 0, .. Exif()];

        var ilocEnd = iloc + BinaryPrimitives.ReadInt32BigEndian(source.AsSpan(iloc));
        var iinfEnd = iinf + BinaryPrimitives.ReadInt32BigEndian(source.AsSpan(iinf));
        var entry = new byte[ilocEntry];
        entry[1] = 2; entry[5] = 1;
        BinaryPrimitives.WriteInt32BigEndian(entry.AsSpan(6), source.Length + shift);
        BinaryPrimitives.WriteInt32BigEndian(entry.AsSpan(10), payload.Length);
        byte[] result = [.. source[..ilocEnd], .. entry, .. source[ilocEnd..iinfEnd], .. infe, .. source[iinfEnd..], .. payload];

        void Add(int at, int value) => BinaryPrimitives.WriteInt32BigEndian(result.AsSpan(at), BinaryPrimitives.ReadInt32BigEndian(result.AsSpan(at)) + value);
        Add(meta, shift);
        Add(iloc, ilocEntry);
        Add(iinf + ilocEntry, infe.Length);
        Add(mdat + shift, payload.Length);
        result[iloc + 15] = 2; // item_count
        result[iinf + ilocEntry + 13] = 2; // entry_count
        Add(iloc + 22, shift); // extent offset of the picture itself
        return result;
    }
}
