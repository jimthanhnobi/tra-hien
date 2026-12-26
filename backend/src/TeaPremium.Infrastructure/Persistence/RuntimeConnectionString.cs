using Npgsql;

namespace TeaPremium.Infrastructure.Persistence;

/// <summary>
/// The one connection string that requests and periodic jobs share, so that they also share one pool.
/// </summary>
internal static class RuntimeConnectionString
{
    /// <summary>
    /// Npgsql allows 100 connections by default, but infra/compose.prod.yml starts PostgreSQL with
    /// max_connections=60. The rest is for migrations, backups, health checks and operators.
    /// </summary>
    internal const int DefaultMaximumPoolSize = 40;

    internal static string Create(string connectionString, bool production)
    {
        var options = new NpgsqlConnectionStringBuilder(connectionString)
        {
            // Session locks and session settings require a pinned physical connection.
            Multiplexing = false
        };
        // Keys holds only the options that the configured string names, under their canonical name.
        if (!options.Keys.Contains("Maximum Pool Size", StringComparer.OrdinalIgnoreCase))
            options.MaxPoolSize = Math.Max(DefaultMaximumPoolSize, options.MinPoolSize);
        if (production)
            options.NoResetOnClose = false;
        return options.ConnectionString;
    }
}
