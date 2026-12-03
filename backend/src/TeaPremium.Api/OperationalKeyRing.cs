using Microsoft.AspNetCore.DataProtection.KeyManagement;
using TeaPremium.Application.Time;

namespace TeaPremium.Api;

internal sealed class OperationalKeyRing(IServiceScopeFactory scopeFactory, IClock clock)
{
    private int _accepted;

    public bool Accept(bool refresh)
    {
        if (!refresh && Volatile.Read(ref _accepted) == 1)
            return true;

        try
        {
            Check();
            Volatile.Write(ref _accepted, 1);
        }
        catch
        {
            Volatile.Write(ref _accepted, 0);
            throw;
        }
        return true;
    }

    public void Check()
    {
        using var scope = scopeFactory.CreateScope();
        var manager = scope.ServiceProvider.GetRequiredService<IKeyManager>();
        foreach (var key in manager.GetAllKeys())
        {
            if (key.CreateEncryptor() is null)
                throw new InvalidOperationException("A retained Data Protection key could not be opened.");
        }
    }

    public void Rotate()
    {
        Check();
        using var scope = scopeFactory.CreateScope();
        var now = clock.UtcNow;
        scope.ServiceProvider.GetRequiredService<IKeyManager>().CreateNewKey(now, now.AddDays(90));
        Check();
    }
}
