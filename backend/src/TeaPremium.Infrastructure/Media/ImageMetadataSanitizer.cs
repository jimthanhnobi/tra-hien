using System.Buffers.Binary;
using TeaPremium.Application.Media;

namespace TeaPremium.Infrastructure.Media;

/// <summary>
/// Lossless removal of EXIF/GPS, XMP, comments and embedded extras from customer photos before they become public.
/// Pixels are never re-encoded; only the display orientation is written back. The same input always gives the same
/// output, because a retried upload must produce identical bytes. Returns null when the container cannot be read
/// completely: the caller must reject the file rather than publish something it could not clean.
/// </summary>
public static class ImageMetadataSanitizer
{
    public static StoredMedia? Sanitize(StoredMedia content)
    {
        try
        {
            var clean = content.MimeType switch
            {
                "image/jpeg" => Jpeg(content.Bytes),
                "image/png" => Png(content.Bytes),
                "image/webp" => WebP(content.Bytes),
                "image/avif" => Avif(content.Bytes),
                _ => null
            };
            return clean is null ? null : new StoredMedia(clean, content.MimeType);
        }
        catch (Exception ex) when (ex is ArgumentOutOfRangeException or IndexOutOfRangeException or OverflowException)
        {
            return null; // Truncated or lying length field.
        }
    }

    // ---- JPEG: keep only what decoding needs (JFIF, ICC profile, Adobe colour transform). ----
    private static byte[]? Jpeg(byte[] source)
    {
        if (source.Length < 4 || source[0] != 0xFF || source[1] != 0xD8) return null;
        using var body = new MemoryStream(source.Length);
        ushort orientation = 0;
        byte[]? jfif = null;
        var i = 2;
        while (true)
        {
            if (source[i] != 0xFF) return null;
            while (source[i] == 0xFF) i++;
            var marker = source[i++];
            if (marker == 0xD9)
            {
                break; // End of the primary image: thumbnails, depth maps and motion clips after it are dropped.
            }

            if (marker is 0x00 or 0x01 or (>= 0xD0 and <= 0xD8)) return null;
            var length = BinaryPrimitives.ReadUInt16BigEndian(source.AsSpan(i, 2));
            if (length < 2) return null;
            var payload = source.AsSpan(i + 2, length - 2);
            i += length;

            switch (marker)
            {
                case 0xE0 when payload.StartsWith("JFIF\0"u8) && payload.Length >= 14:
                    jfif ??= [.. payload[..12], 0, 0]; // Without the embedded thumbnail.
                    continue;
                case 0xE1:
                    if (orientation == 0 && payload.StartsWith("Exif\0\0"u8)) orientation = Orientation(payload[6..]);
                    continue;
                case 0xE2 when payload.StartsWith("ICC_PROFILE\0"u8):
                case 0xEE when payload.StartsWith("Adobe"u8):
                    break;
                case >= 0xE0 and <= 0xEF or 0xFE:
                    continue;
            }

            WriteJpegSegment(body, marker, payload);
            if (marker != 0xDA) continue;

            var scan = i;
            while (source[i] != 0xFF || source[i + 1] is 0x00 or (>= 0xD0 and <= 0xD7)) i++;
            body.Write(source, scan, i - scan);
        }

        using var output = new MemoryStream(source.Length);
        output.Write([0xFF, 0xD8]);
        if (jfif is not null) WriteJpegSegment(output, 0xE0, jfif);
        if (orientation is >= 2 and <= 8) WriteJpegSegment(output, 0xE1, [.. "Exif\0\0"u8, .. OrientationTiff(orientation)]);
        body.WriteTo(output);
        output.Write([0xFF, 0xD9]);
        return output.ToArray();
    }

    private static void WriteJpegSegment(MemoryStream output, byte marker, ReadOnlySpan<byte> payload)
    {
        Span<byte> header = [0xFF, marker, 0, 0];
        BinaryPrimitives.WriteUInt16BigEndian(header[2..], checked((ushort)(payload.Length + 2)));
        output.Write(header);
        output.Write(payload);
    }

    // ---- PNG: allow-list of chunks that affect rendering. ----
    private static readonly HashSet<string> PngChunks = new(StringComparer.Ordinal)
    {
        "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCV", "cLLI",
        "pHYs", "bKGD", "acTL", "fcTL", "fdAT"
    };

    private static byte[]? Png(byte[] source)
    {
        ReadOnlySpan<byte> signature = [137, 80, 78, 71, 13, 10, 26, 10];
        if (!source.AsSpan().StartsWith(signature)) return null;
        using var output = new MemoryStream(source.Length);
        output.Write(signature);
        ushort orientation = 0;
        var i = signature.Length;
        while (true)
        {
            var length = checked((int)BinaryPrimitives.ReadUInt32BigEndian(source.AsSpan(i, 4)));
            var type = FourCc(source.AsSpan(i + 4, 4));
            var chunk = source.AsSpan(i, checked(length + 12));
            i += chunk.Length;
            if (type == "eXIf")
            {
                orientation = Orientation(chunk.Slice(8, length));
                continue;
            }

            if (type == "IEND")
            {
                if (orientation is >= 2 and <= 8) WritePngChunk(output, "eXIf"u8, OrientationTiff(orientation));
                output.Write(chunk);
                return output.ToArray();
            }

            if (PngChunks.Contains(type)) output.Write(chunk);
        }
    }

    private static void WritePngChunk(MemoryStream output, ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        Span<byte> number = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(number, data.Length);
        output.Write(number);
        output.Write(type);
        output.Write(data);
        BinaryPrimitives.WriteUInt32BigEndian(number, Crc32([.. type, .. data]));
        output.Write(number);
    }

    private static uint Crc32(ReadOnlySpan<byte> data)
    {
        var crc = uint.MaxValue;
        foreach (var value in data)
        {
            crc ^= value;
            for (var bit = 0; bit < 8; bit++) crc = (crc & 1) != 0 ? 0xEDB88320u ^ (crc >> 1) : crc >> 1;
        }

        return ~crc;
    }

    // ---- WebP: allow-list of RIFF chunks; the feature flags must match what is left. ----
    private static byte[]? WebP(byte[] source)
    {
        var bytes = source.AsSpan();
        if (bytes.Length < 20 || !bytes.StartsWith("RIFF"u8) || !bytes[8..12].SequenceEqual("WEBP"u8)) return null;
        var end = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(bytes[4..8]) + 8);
        if (end > source.Length) return null;
        using var output = new MemoryStream(source.Length);
        output.Write(bytes[..12]);
        ushort orientation = 0;
        var extendedAt = -1;
        var i = 12;
        while (i < end)
        {
            var name = bytes.Slice(i, 4);
            var length = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(bytes.Slice(i + 4, 4)));
            var data = bytes.Slice(i + 8, length);
            if (i + 8 + length > end) return null;
            i = checked(i + 8 + length + (length & 1));
            switch (FourCc(name))
            {
                case "VP8X":
                    if (length < 10 || extendedAt >= 0) return null;
                    extendedAt = (int)output.Length + 8;
                    break;
                case "VP8 " or "VP8L" or "ALPH" or "ANIM" or "ANMF" or "ICCP":
                    break;
                case "EXIF":
                    orientation = Orientation(data.StartsWith("Exif\0\0"u8) ? data[6..] : data);
                    continue;
                default:
                    continue;
            }

            WriteRiffChunk(output, name, data);
        }

        var keepOrientation = extendedAt >= 0 && orientation is >= 2 and <= 8;
        if (keepOrientation) WriteRiffChunk(output, "EXIF"u8, OrientationTiff(orientation));
        var result = output.ToArray();
        BinaryPrimitives.WriteUInt32LittleEndian(result.AsSpan(4), (uint)result.Length - 8);
        if (extendedAt >= 0)
        {
            const byte exif = 0x08, xmp = 0x04;
            result[extendedAt] = (byte)((result[extendedAt] & ~(exif | xmp)) | (keepOrientation ? exif : 0));
        }

        return result;
    }

    private static void WriteRiffChunk(MemoryStream output, ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        Span<byte> length = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32LittleEndian(length, (uint)data.Length);
        output.Write(type);
        output.Write(length);
        output.Write(data);
        if ((data.Length & 1) != 0) output.WriteByte(0);
    }

    // ---- AVIF: file offsets are absolute, so metadata items are blanked in place instead of being cut out. ----
    // Orientation lives in the irot/imir properties and is untouched.
    private const int MaxExtents = 4096;

    private static byte[]? Avif(byte[] source)
    {
        var result = (byte[])source.Clone();
        (int Start, int End)? meta = null;
        foreach (var box in Boxes(result, 0, result.Length))
        {
            switch (box.Type)
            {
                case "ftyp" or "mdat":
                    break;
                case "meta" when meta is null:
                    meta = (box.Start + 4, box.End); // FullBox: version + flags.
                    break;
                case "free" or "skip" or "uuid":
                    result.AsSpan(box.Start, box.End - box.Start).Clear();
                    break;
                default:
                    return null; // Image sequences (moov) and unknown boxes may carry metadata we do not parse.
            }
        }

        if (meta is not { } root) return null;
        Dictionary<uint, string>? types = null;
        List<(uint Item, int Method, long Offset, long Length)>? extents = null;
        var idatStart = -1;
        foreach (var box in Boxes(result, root.Start, root.End))
        {
            // One table each, as the format says: every extra copy would be parsed again, whatever the caps inside it.
            if ((box.Type == "iinf" && types is not null) || (box.Type == "iloc" && extents is not null)) return null;
            if (box.Type == "iinf") types = ItemTypes(result, box.Start, box.End);
            else if (box.Type == "iloc") extents = ItemExtents(result, box.Start, box.End);
            else if (box.Type == "idat") idatStart = box.Start;
            else if (box.Type is "udta" or "uuid" or "free" or "skip") result.AsSpan(box.Start, box.End - box.Start).Clear();
        }

        if (types is null || extents is null) return null;
        long cleared = 0;
        foreach (var (item, method, offset, length) in extents)
        {
            if (!types.TryGetValue(item, out var type)) return null;
            if (method is not (0 or 1) || (method == 1 && idatStart < 0)) return null;
            var start = checked((int)(offset + (method == 1 ? idatStart : 0)));
            var target = result.AsSpan(start, checked((int)length));
            if (type is "av01" or "grid" or "iovl" or "tmap") continue;
            // Zero length means "to the end of the file"; real encoders never use it for metadata. Metadata that adds
            // up to more than the file overlaps itself, which only a hostile file does.
            if (length == 0 || (cleared += length) > result.Length) return null;
            target.Clear();
            // A readable, empty EXIF block: offset 0, then a TIFF header whose directory has no entries.
            ReadOnlySpan<byte> empty = [0, 0, 0, 0, 0x4D, 0x4D, 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0];
            if (type == "Exif" && target.Length >= empty.Length) empty.CopyTo(target);
        }

        return result;
    }

    private static Dictionary<uint, string> ItemTypes(byte[] bytes, int start, int end)
    {
        var types = new Dictionary<uint, string>();
        var entries = start + 4 + (bytes[start] == 0 ? 2 : 4);
        foreach (var box in Boxes(bytes, entries, end))
        {
            if (box.Type != "infe") continue;
            var version = bytes[box.Start];
            if (version is not (2 or 3)) throw new ArgumentOutOfRangeException(nameof(bytes));
            var i = box.Start + 4;
            var id = (uint)ReadNumber(bytes, ref i, version == 2 ? 2 : 4);
            i += 2; // item_protection_index
            types[id] = FourCc(bytes.AsSpan(i, 4));
        }

        return types;
    }

    private static List<(uint, int, long, long)> ItemExtents(byte[] bytes, int start, int end)
    {
        var version = bytes[start];
        ArgumentOutOfRangeException.ThrowIfGreaterThan(version, 2);
        var i = start + 4;
        int offsetSize = bytes[i] >> 4, lengthSize = bytes[i] & 15, baseSize = bytes[i + 1] >> 4;
        var indexSize = version == 0 ? 0 : bytes[i + 1] & 15;
        i += 2;
        var count = ReadNumber(bytes, ref i, version == 2 ? 4 : 2);
        var extents = new List<(uint, int, long, long)>();
        var items = new HashSet<uint>();
        for (long n = 0; n < count; n++)
        {
            var item = (uint)ReadNumber(bytes, ref i, version == 2 ? 4 : 2);
            if (!items.Add(item)) throw new ArgumentOutOfRangeException(nameof(bytes));
            var method = version == 0 ? 0 : (int)ReadNumber(bytes, ref i, 2) & 15;
            i += 2; // data_reference_index
            var origin = ReadNumber(bytes, ref i, baseSize);
            var extentCount = ReadNumber(bytes, ref i, 2);
            // Extents can take zero bytes in the table, so the file size alone does not bound them.
            ArgumentOutOfRangeException.ThrowIfGreaterThan(extents.Count + extentCount, MaxExtents);
            for (long e = 0; e < extentCount; e++)
            {
                i += indexSize;
                var offset = ReadNumber(bytes, ref i, offsetSize);
                var length = ReadNumber(bytes, ref i, lengthSize);
                extents.Add((item, method, checked(origin + offset), length));
            }

            ArgumentOutOfRangeException.ThrowIfGreaterThan(i, end);
        }

        return extents;
    }

    private static long ReadNumber(byte[] bytes, ref int position, int size)
    {
        if (size is not (0 or 2 or 4 or 8)) throw new ArgumentOutOfRangeException(nameof(size));
        ulong value = 0;
        foreach (var part in bytes.AsSpan(position, size)) value = (value << 8) | part;
        position += size;
        return checked((long)value);
    }

    private static List<(string Type, int Start, int End)> Boxes(byte[] bytes, int start, int end)
    {
        var boxes = new List<(string, int, int)>();
        while (start < end)
        {
            long size = BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(start, 4));
            var type = FourCc(bytes.AsSpan(start + 4, 4));
            var header = 8;
            if (size == 1)
            {
                size = checked((long)BinaryPrimitives.ReadUInt64BigEndian(bytes.AsSpan(start + 8, 8)));
                header = 16;
            }
            else if (size == 0)
            {
                size = end - start;
            }

            if (size < header || size > end - start) throw new ArgumentOutOfRangeException(nameof(bytes));
            boxes.Add((type, start + header, start + (int)size));
            start += (int)size;
        }

        return boxes;
    }

    // ---- EXIF orientation (tag 0x0112), the only EXIF value that changes how the photo is shown. ----
    private static ushort Orientation(ReadOnlySpan<byte> tiff)
    {
        if (tiff.Length < 8) return 0;
        var little = tiff.StartsWith("II"u8);
        if (!little && !tiff.StartsWith("MM"u8)) return 0;
        var directory = Read32(tiff[4..], little);
        if (directory > tiff.Length - 2) return 0;
        var entries = tiff[((int)directory + 2)..];
        var count = Read16(tiff[(int)directory..], little);
        for (var n = 0; n < count && entries.Length >= 12; n++, entries = entries[12..])
        {
            if (Read16(entries, little) == 0x0112) return Read16(entries[8..], little);
        }

        return 0;
    }

    private static byte[] OrientationTiff(ushort orientation) =>
    [
        0x4D, 0x4D, 0, 42, 0, 0, 0, 8,
        0, 1,
        0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, (byte)orientation, 0, 0,
        0, 0, 0, 0
    ];

    private static ushort Read16(ReadOnlySpan<byte> bytes, bool little) =>
        little ? BinaryPrimitives.ReadUInt16LittleEndian(bytes) : BinaryPrimitives.ReadUInt16BigEndian(bytes);

    private static uint Read32(ReadOnlySpan<byte> bytes, bool little) =>
        little ? BinaryPrimitives.ReadUInt32LittleEndian(bytes) : BinaryPrimitives.ReadUInt32BigEndian(bytes);

    private static string FourCc(ReadOnlySpan<byte> bytes) => System.Text.Encoding.Latin1.GetString(bytes[..4]);
}
