using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace TeaPremium.Infrastructure.Persistence;

public sealed class RuntimeDatabaseRoleGuard : DbConnectionInterceptor
{
    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData)
    {
        try
        {
            using var command = IdentityCommand(connection);
            AssertRole(command.ExecuteScalar());
        }
        catch
        {
            connection.Close();
            throw;
        }
    }

    public override async Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData,
        CancellationToken cancellationToken = default)
    {
        try
        {
            await using var command = IdentityCommand(connection);
            AssertRole(await command.ExecuteScalarAsync(cancellationToken));
        }
        catch
        {
            await connection.CloseAsync();
            throw;
        }
    }

    public static async Task RequireAsync(DbConnection connection, CancellationToken cancellationToken)
    {
        await using var command = IdentityCommand(connection);
        AssertRole(await command.ExecuteScalarAsync(cancellationToken));
    }

    private static DbCommand IdentityCommand(DbConnection connection)
    {
        var command = connection.CreateCommand();
        command.CommandText = "SELECT current_user::text WHERE current_user = session_user";
        command.CommandTimeout = 3;
        return command;
    }

    private static void AssertRole(object? role)
    {
        if (role is not "tp_app")
            throw new RuntimeDatabaseRoleException();
    }
}

public sealed class RuntimeDatabaseRoleException() : InvalidOperationException("Application database identity is invalid.");
