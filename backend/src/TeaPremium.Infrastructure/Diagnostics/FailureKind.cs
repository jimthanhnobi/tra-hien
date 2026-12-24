using Npgsql;

namespace TeaPremium.Infrastructure.Diagnostics;

/// <summary>
/// Names a failure for logs and alerts by exception types and the PostgreSQL error code only.
/// Messages, parameters and stack data can hold personal data, so they are never read here.
/// </summary>
public static class FailureKind
{
    private const string DataKey = "TeaPremium.FailureKind";
    private const int MaxDepth = 4;

    public static string Of(Exception exception)
    {
        ArgumentNullException.ThrowIfNull(exception);
        var parts = new List<string>(MaxDepth);
        for (var current = exception; current is not null && parts.Count < MaxDepth; current = current.InnerException)
        {
            if (current.Data[DataKey] is string known)
            {
                parts.Add(known);
                break;
            }

            var name = current.GetType().Name;
            parts.Add(current is PostgresException { SqlState: { Length: 5 } state } && state.All(char.IsAsciiLetterOrDigit)
                ? $"{name}:{state}"
                : name);
        }

        return string.Join(" > ", parts);
    }

    /// <summary>Carries the kind of <paramref name="cause"/> on an exception that must not reference the cause itself.</summary>
    public static T WithKindOf<T>(this T exception, Exception cause) where T : Exception
    {
        ArgumentNullException.ThrowIfNull(exception);
        exception.Data[DataKey] = Of(cause);
        return exception;
    }
}
