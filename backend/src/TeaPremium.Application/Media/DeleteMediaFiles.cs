namespace TeaPremium.Application.Media;

// Outbox contract: rows are deleted in the business transaction, files only after it commits. Keys carry no PII.
public sealed record DeleteMediaFiles(string Purpose, string[] Keys)
{
    public const string Message = "DeleteMediaFiles";
}
