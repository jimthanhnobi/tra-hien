using System.Security.Claims;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Store;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Api.Middleware;

public sealed class HttpAuditContext(IHttpContextAccessor accessor) : IAuditContext
{
    public string ActorType => ResolveActor(accessor.HttpContext).Type;
    public Guid? ActorId => ResolveActor(accessor.HttpContext).Id;
    public string? CorrelationId => accessor.HttpContext?.TraceIdentifier;

    private static (string Type, Guid? Id) ResolveActor(HttpContext? context)
    {
        if (context?.User is not { } principal)
        {
            return ("system", null);
        }

        var path = context.Request.Path;
        var adminOnly = path.StartsWithSegments("/api/v1/admin");
        var customerOnly = path.StartsWithSegments("/api/v1/store") || path.StartsWithSegments("/api/v1/account");

        var verified = principal.Identities
            .Where(identity => identity.IsAuthenticated && IsAllowedScheme(identity.AuthenticationType, adminOnly, customerOnly))
            .Select(identity => (
                Type: identity.AuthenticationType == AdminSecurity.Scheme ? "staff" : "customer",
                Id: Guid.TryParse(identity.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var id) ? id : Guid.Empty))
            .Where(actor => actor.Id != Guid.Empty)
            .ToArray();

        return verified.Length == 1 ? (verified[0].Type, verified[0].Id) : ("system", null);
    }

    private static bool IsAllowedScheme(string? authenticationType, bool adminOnly, bool customerOnly)
    {
        if (adminOnly)
        {
            return authenticationType == AdminSecurity.Scheme;
        }

        if (customerOnly)
        {
            return authenticationType == StoreSecurity.CustomerScheme;
        }

        return authenticationType is AdminSecurity.Scheme or StoreSecurity.CustomerScheme;
    }
}
