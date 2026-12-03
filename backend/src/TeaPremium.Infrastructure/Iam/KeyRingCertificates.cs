using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;

namespace TeaPremium.Infrastructure.Iam;

internal static class KeyRingCertificates
{
    internal static void Configure(IDataProtectionBuilder builder, IConfiguration configuration, bool production)
    {
        var path = configuration["Iam:KeyCertificatePath"];
        if (string.IsNullOrWhiteSpace(path))
        {
            if (production)
                throw new InvalidOperationException("A Data Protection certificate is required.");
            return;
        }

        var previous = configuration.GetSection("Iam:PreviousKeyCertificates").Get<string[]>() ?? [];
        var passwordFile = configuration["Iam:KeyCertificatePasswordFile"];
        var active = Load(path, passwordFile, production ? null : configuration["Iam:KeyCertificatePassword"]);
        var certificates = new List<X509Certificate2> { active };
        foreach (var name in previous)
        {
            if (string.IsNullOrEmpty(name) || name.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not '-' and not '_'))
                throw new InvalidOperationException("Invalid previous Data Protection certificate identifier.");

            var directory = Path.Combine(Path.GetDirectoryName(path) ?? ".", "previous", name);
            certificates.Add(Load(Path.Combine(directory, "certificate.pfx"), Path.Combine(directory, "password"), null));
        }

        builder.ProtectKeysWithCertificate(active).UnprotectKeysWithAnyCertificate([.. certificates]);
    }

    private static X509Certificate2 Load(string path, string? passwordFile, string? fallback)
    {
        try
        {
            var password = passwordFile is null ? fallback : File.ReadAllText(passwordFile).TrimEnd('\r', '\n');
            var certificate = X509CertificateLoader.LoadPkcs12FromFile(path, password, X509KeyStorageFlags.EphemeralKeySet);
            if (certificate.HasPrivateKey)
                return certificate;

            certificate.Dispose();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or CryptographicException)
        {
            throw new InvalidOperationException("Data Protection certificate material could not be loaded.");
        }

        throw new InvalidOperationException("Data Protection requires a certificate private key.");
    }
}
