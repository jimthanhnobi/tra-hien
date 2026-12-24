namespace TeaPremium.Application.Outbox;

// 02 §5.8 / BR-SEO-34: delivery is at-least-once; the receiver must treat repeated tags idempotently.
public sealed record StorefrontInvalidate(string[] Tags)
{
    public const string Message = "StorefrontInvalidate";

    // Refreshes only the storefront reads that depend on stock (product lists, topic pages). "catalog" would also
    // drop the menu, taxonomy pages and articles, and nearly every order of a unique piece crosses the stock boundary.
    // BR-INV-12 and 02 §5.8 still name "catalog" here; the difference awaits the Owner as GAP-CACHE-01.
    public const string StockTag = "stock";
}
