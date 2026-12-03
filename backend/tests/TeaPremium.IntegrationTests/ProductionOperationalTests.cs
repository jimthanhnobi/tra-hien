using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Api.Iam;

namespace TeaPremium.IntegrationTests;

public sealed class ProductionOperationalTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Theory]
    [InlineData("tp_app", HttpStatusCode.OK)]
    [InlineData("tp_owner", HttpStatusCode.ServiceUnavailable)]
    [InlineData("tp_readonly", HttpStatusCode.ServiceUnavailable)]
    [InlineData("postgres", HttpStatusCode.ServiceUnavailable)]
    [InlineData("postgres-as-runtime", HttpStatusCode.ServiceUnavailable)]
    public async Task ReadinessAndBusinessTrafficRequireTheRuntimeDatabaseRole(string role, HttpStatusCode expected)
    {
        await using var database = await P009Harness.CreateAsync(fixture);
        await DatabaseProvisioning.MigrateAsync(database.OwnerConnection);
        var server = await SharedPostgresServer.GetAsync();
        var connection = role.StartsWith("postgres", StringComparison.Ordinal)
            ? new NpgsqlConnectionStringBuilder(server.AdminConnection)
            {
                Database = database.Database,
                Options = role == "postgres-as-runtime" ? "-c role=tp_app" : null
            }.ConnectionString
            : DatabaseProvisioning.Login(database.OwnerConnection, role);
        if (role == "postgres-as-runtime")
        {
            await using var original = new NpgsqlConnection(connection);
            await original.OpenAsync();
            await using var query = new NpgsqlCommand("SELECT current_user::text || ':' || session_user::text", original);
            Assert.Equal("tp_app:postgres", await query.ExecuteScalarAsync());
        }
        await using var api = Host(connection, database.CertificatePath);
        using var client = CreateClient(api);
        Assert.Equal("Healthy", await client.GetStringAsync("/health/live"));
        using var health = await client.GetAsync("/health/ready");
        Assert.Equal(expected, health.StatusCode);
        Assert.Equal(expected == HttpStatusCode.OK ? "Healthy" : "Unhealthy", await health.Content.ReadAsStringAsync());
        using var settings = await client.GetAsync("/api/v1/store/settings");
        Assert.Equal(expected, settings.StatusCode);
    }

    [Fact]
    public async Task RetainedKeyPreflightAndAdminCookiesSurviveCertificateRotation()
    {
        await using var database = await P009Harness.CreateAsync(fixture);
        await DatabaseProvisioning.MigrateAsync(database.OwnerConnection);
        var directory = Directory.CreateTempSubdirectory("p310-keyring-");
        try
        {
            var active = Path.Combine(directory.FullName, "active.pfx");
            var previous = Directory.CreateDirectory(Path.Combine(directory.FullName, "previous", "cert-a"));
            File.Copy(database.CertificatePath, Path.Combine(previous.FullName, "certificate.pfx"));
            await File.WriteAllTextAsync(Path.Combine(previous.FullName, "password"), "");

            string protectedA;
            string cookies;
            string token;
            Guid keyA;
            await using (var api = Host(database.RuntimeConnection, database.CertificatePath))
            {
                using var client = CreateClient(api);
                var initial = await CsrfAsync(client, null);
                using var login = await PostAsync(client, "login", initial.Token, initial.Cookie,
                    new LoginRequest("owner@example.test", P009Harness.Password, null));
                Assert.Equal(HttpStatusCode.OK, login.StatusCode);
                cookies = Cookies(login);
                var authenticated = await CsrfAsync(client, cookies);
                cookies += "; " + authenticated.Cookie;
                token = authenticated.Token;
                protectedA = Protector(api).Protect("synthetic-A");
                keyA = Assert.Single(api.Services.GetRequiredService<IKeyManager>().GetAllKeys()).KeyId;
            }

            await using (var restarted = Host(database.RuntimeConnection, database.CertificatePath))
            {
                using var client = CreateClient(restarted, cookies);
                using var me = await client.GetAsync("/api/v1/admin/auth/me");
                Assert.Equal(HttpStatusCode.OK, me.StatusCode);
                Assert.Equal("synthetic-A", Protector(restarted).Unprotect(protectedA));
            }

            using var rsa = RSA.Create(2048);
            var request = new CertificateRequest("CN=Disposable Rotation B", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            using var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddDays(1));
            await File.WriteAllBytesAsync(active, certificate.Export(X509ContentType.Pfx));
            Guid keyB;
            await using (var rotated = Host(database.RuntimeConnection, active, "cert-a"))
            {
                using var client = CreateClient(rotated, cookies);
                using var ready = await client.GetAsync("/health/ready");
                Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
                Assert.Equal("synthetic-A", Protector(rotated).Unprotect(protectedA));
                var now = DateTimeOffset.UtcNow;
                keyB = rotated.Services.GetRequiredService<IKeyManager>().CreateNewKey(now, now.AddDays(90)).KeyId;
                Assert.NotEqual(keyA, keyB);
            }

            string protectedB;
            await using (var activated = Host(database.RuntimeConnection, active, "cert-a"))
            {
                using var client = CreateClient(activated, cookies);
                protectedB = Protector(activated).Protect("synthetic-B");
                Assert.Equal(keyB, new Guid(WebEncoders.Base64UrlDecode(protectedB).AsSpan(4, 16)));
                using var logout = await PostAsync(client, "logout", token, null, new { });
                Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
            }

            await using var missingPrevious = Host(database.RuntimeConnection, active);
            using var missing = CreateClient(missingPrevious);
            using var failed = await missing.GetAsync("/health/ready");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
            Assert.Equal("Unhealthy", await failed.Content.ReadAsStringAsync());
            Assert.Equal("synthetic-B", Protector(missingPrevious).Unprotect(protectedB));
            using var rejected = await missing.GetAsync("/api/v1/store/settings");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, rejected.StatusCode);

            File.Copy(active, Path.Combine(previous.FullName, "certificate.pfx"), overwrite: true);
            await using var incorrectPrevious = Host(database.RuntimeConnection, active, "cert-a");
            using var incorrect = CreateClient(incorrectPrevious);
            using var wrongCertificate = await incorrect.GetAsync("/health/ready");
            Assert.Equal(HttpStatusCode.ServiceUnavailable, wrongCertificate.StatusCode);
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    private static WebApplicationFactory<Program> Host(string connection, string certificate, string? previous = null)
        => new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production")
                .UseSetting("ConnectionStrings:Default", connection)
                .UseSetting("Iam:AdminHost", "localhost")
                .UseSetting("Iam:KeyCertificatePath", certificate);
            if (previous is not null)
                builder.UseSetting("Iam:PreviousKeyCertificates:0", previous);
            builder.ConfigureServices(services =>
            {
                foreach (var hosted in services.Where(x => x.ServiceType == typeof(Microsoft.Extensions.Hosting.IHostedService)).ToArray())
                    services.Remove(hosted);
            });
        });

    private static HttpClient CreateClient(WebApplicationFactory<Program> api, string? cookie = null)
    {
        var client = api.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = false,
            AllowAutoRedirect = false
        });
        if (cookie is not null)
            client.DefaultRequestHeaders.Add("Cookie", cookie);
        return client;
    }

    private static IDataProtector Protector(WebApplicationFactory<Program> api)
        => api.Services.GetRequiredService<IDataProtectionProvider>().CreateProtector("P3-10 synthetic rotation proof");

    private static string Cookies(HttpResponseMessage response)
        => string.Join("; ", response.Headers.GetValues("Set-Cookie").Select(value => value.Split(';', 2)[0]));

    private static async Task<(string Token, string Cookie)> CsrfAsync(HttpClient client, string? cookie)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/auth/csrf");
        if (cookie is not null)
            request.Headers.Add("Cookie", cookie);
        using var response = await client.SendAsync(request);
        response.EnsureSuccessStatusCode();
        return ((await response.Content.ReadFromJsonAsync<CsrfResponse>())!.Token, Cookies(response));
    }

    private static async Task<HttpResponseMessage> PostAsync(HttpClient client, string action, string token, string? cookie, object body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/auth/" + action)
        {
            Content = JsonContent.Create(body)
        };
        request.Headers.Add("X-CSRF-TOKEN", token);
        if (cookie is not null)
            request.Headers.Add("Cookie", cookie);
        return await client.SendAsync(request);
    }
}
