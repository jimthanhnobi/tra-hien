using TeaPremium.Application.Results;

namespace TeaPremium.Api.Middleware;

internal sealed class RejectSensitiveSearchQuery;

// Endpoint middleware runs after authorization and before minimal API query binding.
public sealed class AdminSearchQueryMiddleware(RequestDelegate next)
{
    public Task InvokeAsync(HttpContext context)
    {
        if (context.GetEndpoint()?.Metadata.GetMetadata<RejectSensitiveSearchQuery>() is not null
            && context.Request.Query.ContainsKey("q"))
        {
            return new Error("validation_failed", "Nội dung yêu cầu không hợp lệ.", ErrorType.Validation)
                .ToProblem(context).ExecuteAsync(context);
        }

        return next(context);
    }
}
