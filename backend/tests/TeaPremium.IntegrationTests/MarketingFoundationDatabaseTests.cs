using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Npgsql;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CrmSalesFinanceFixture;

namespace TeaPremium.IntegrationTests;

public sealed class MarketingFoundationDatabaseTests(CrmSalesFinanceFixture fixture) : IClassFixture<CrmSalesFinanceFixture>
{
    private static readonly string[] ExpectedMarketingTables =
    [
        "campaign_products",
        "campaign_recipients",
        "campaigns",
        "link_clicks",
        "referral_codes",
        "referrals",
        "tracking_links"
    ];

    [Fact]
    public async Task Migration14HasNoPendingChangesCreates7Tables4DeferredFks2PartialIndexesAndGrants()
    {
        var c = await fixture.DatabaseAsync();
        await using var db = Context(c);

        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(ExpectedMigrationHistory.Latest, await db.Database.GetAppliedMigrationsAsync());

        var assembly = db.GetService<IMigrationsAssembly>();
        var id = Assert.Single(assembly.Migrations.Keys, key => key.EndsWith("_P5_01_MarketingFoundation", StringComparison.Ordinal));
        var migration = assembly.CreateMigration(assembly.Migrations[id], db.Database.ProviderName!);
        Assert.Equal(7, migration.UpOperations.OfType<CreateTableOperation>().Count());

        var actualTables = (await ScalarAsync<string[]>(c, """
            SELECT ARRAY(SELECT tablename FROM pg_tables WHERE schemaname = 'marketing' ORDER BY tablename)
            """));
        Assert.Equal(ExpectedMarketingTables, actualTables);

        // Verify 4 deferred G03 foreign keys exist with exact delete rules.
        var fkRows = await ScalarAsync<string[]>(c, """
            SELECT ARRAY(
              SELECT conname::text || ':' || confdeltype::text
              FROM pg_constraint
              WHERE conname IN (
                'fk_orders_tracking_link_id',
                'fk_orders_campaign_id',
                'fk_interactions_campaign',
                'fk_expenses_campaign_id'
              )
              ORDER BY conname
            )
            """);
        Assert.Equal(
            [
                "fk_expenses_campaign_id:a",
                "fk_interactions_campaign:n",
                "fk_orders_campaign_id:a",
                "fk_orders_tracking_link_id:a"
            ],
            fkRows);

        // Verify 2 partial indexes exist.
        var partialIndexes = await ScalarAsync<string[]>(c, """
            SELECT ARRAY(
              SELECT indexname FROM pg_indexes
              WHERE (schemaname = 'finance' AND indexname = 'ix_expenses_campaign')
                 OR (schemaname = 'marketing' AND indexname = 'ix_referrals_pending')
              ORDER BY indexname
            )
            """);
        Assert.Equal(["ix_expenses_campaign", "ix_referrals_pending"], partialIndexes);

        // Preflight passes cleanly after Migration #14.
        await ExecuteAsync(c, GrantsSql.Preflight);
    }

    [Fact]
    public async Task MarketingGrantsEnforceTpAppAndTpReadonlyLeastPrivilegeAndPreflightDetectsDrift()
    {
        var c = await fixture.DatabaseAsync();
        await ExecuteAsync(c, CoreP2Seed);

        var app = DatabaseProvisioning.Login(c, "tp_app");
        var ro = DatabaseProvisioning.Login(c, "tp_readonly");
        var campaignId = Guid.CreateVersion7();
        var linkId = Guid.CreateVersion7();
        var clickId = Guid.CreateVersion7();
        var recipientId = Guid.CreateVersion7();
        var referralId = Guid.CreateVersion7();
        var refereeId = Guid.CreateVersion7();

        // tp_app can DML all 7 marketing tables + deferred FK target columns.
        await ExecuteAsync(app, $"""
            INSERT INTO crm.customers(id,code,full_name,phone_e164,origin)
            VALUES ('{refereeId}','KH009901','Referee','+84900009901','web');
            INSERT INTO marketing.campaigns(id,code,name,kind,channel,created_by)
            VALUES ('{campaignId}','tet-2026','Tết 2026','new_arrival','zalo_personal','{StaffId}');
            INSERT INTO marketing.campaign_products(campaign_id,product_id)
            VALUES ('{campaignId}','{ProductId}');
            INSERT INTO marketing.tracking_links(id,code,target_path,campaign_id,channel,created_by)
            VALUES ('{linkId}','MktGrnt1','/san-pham/am','{campaignId}','zalo_personal','{StaffId}');
            INSERT INTO marketing.link_clicks(id,link_id,visitor_id,is_bot)
            VALUES ('{clickId}','{linkId}','{Guid.NewGuid()}',false);
            INSERT INTO marketing.campaign_recipients(id,campaign_id,customer_id,tracking_link_id)
            VALUES ('{recipientId}','{campaignId}','{CustomerId}','{linkId}');
            INSERT INTO marketing.referral_codes(customer_id,code)
            VALUES ('{CustomerId}','REF999');
            INSERT INTO marketing.referrals(id,referrer_customer_id,referee_customer_id,first_order_id,welcome_discount_vnd)
            VALUES ('{referralId}','{CustomerId}','{refereeId}','{OrderId}',100000);
            UPDATE sales.orders SET tracking_link_id='{linkId}', campaign_id='{campaignId}' WHERE id='{OrderId}';
            """);

        // tp_app cannot TRUNCATE or DDL in marketing.
        foreach (var table in ExpectedMarketingTables)
        {
            await ErrorAsync(app, $"TRUNCATE marketing.{table}", "42501");
        }
        await ErrorAsync(app, "CREATE TABLE marketing.forbidden(id int)", "42501");

        // tp_readonly can SELECT all 7 tables and cannot write.
        foreach (var table in ExpectedMarketingTables)
        {
            Assert.True(await ScalarAsync<long>(ro, $"SELECT count(*) FROM marketing.{table}") >= 1);
        }
        await ErrorAsync(ro, "DELETE FROM marketing.link_clicks", "42501");
        await ErrorAsync(ro, "UPDATE marketing.tracking_links SET click_count = 99", "42501");

        // Preflight rejects privilege drift in marketing schema.
        await ExecuteAsync(c, "GRANT TRUNCATE ON marketing.tracking_links TO tp_app");
        var ex = await Assert.ThrowsAsync<PostgresException>(() => ExecuteAsync(c, GrantsSql.Preflight));
        Assert.Contains("Unexpected runtime/backup object privileges", ex.MessageText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task MarketingChecksAndDeferredForeignKeysEnforceIntegrityAndRollbackReappliesCleanly()
    {
        var c = await fixture.DatabaseAsync();
        await ExecuteAsync(c, CoreP2Seed);

        // Open Redirect DB CHECK constraint blocks protocol-relative & external URLs.
        await ErrorAsync(c, "INSERT INTO marketing.tracking_links(id,code,target_path) VALUES (gen_random_uuid(),'BadUrl01','https://evil.example')", "23514", "ck_tracking_links_target_path");
        await ErrorAsync(c, "INSERT INTO marketing.tracking_links(id,code,target_path) VALUES (gen_random_uuid(),'BadUrl02','//evil.example')", "23514", "ck_tracking_links_target_path");
        await ErrorAsync(c, "INSERT INTO marketing.tracking_links(id,code,target_path) VALUES (gen_random_uuid(),'bad!','/')", "23514", "ck_tracking_links_code");
        await ErrorAsync(c, $"INSERT INTO marketing.campaigns(id,code,name,kind,channel,starts_at,ends_at,created_by) VALUES (gen_random_uuid(),'bad-date','Bad','care','zalo_personal','2026-12-10Z','2026-12-01Z','{StaffId}')", "23514", "ck_campaigns_dates");
        await ErrorAsync(c, $"INSERT INTO marketing.referrals(id,referrer_customer_id,referee_customer_id,first_order_id,welcome_discount_vnd) VALUES (gen_random_uuid(),'{CustomerId}','{CustomerId}','{OrderId}',0)", "23514", "ck_referrals_not_self");

        // Deferred FK fk_orders_campaign_id rejects nonexistent campaign_id.
        await ErrorAsync(c, $"UPDATE sales.orders SET campaign_id='{Guid.CreateVersion7()}' WHERE id='{OrderId}'", "23503", "fk_orders_campaign_id");

        // Deferred FK fk_interactions_campaign uses ON DELETE SET NULL.
        var campaignId = Guid.CreateVersion7();
        var interactionId = Guid.CreateVersion7();
        await ExecuteAsync(c, $"""
            INSERT INTO marketing.campaigns(id,code,name,kind,channel,created_by)
            VALUES ('{campaignId}','del-test','Delete Test','care','zalo_personal','{StaffId}');
            INSERT INTO crm.interactions(id,customer_id,staff_id,channel,kind,content,occurred_at,campaign_id)
            VALUES ('{interactionId}','{CustomerId}','{StaffId}','zalo_personal','campaign_message','Test',now(),'{campaignId}');
            DELETE FROM marketing.campaigns WHERE id='{campaignId}';
            """);
        Assert.True(await ScalarAsync<bool>(c, $"SELECT campaign_id IS NULL FROM crm.interactions WHERE id='{interactionId}'"));

        // Verify Down migration back to P3-17 NotFoundLogs and Up back to latest.
        await using var db = Context(c);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(ExpectedMigrationHistory.NotFoundLogs);
        Assert.Equal(0, await ScalarAsync<int>(c, "SELECT count(*)::int FROM pg_tables WHERE schemaname = 'marketing'"));
        Assert.Equal(0, await ScalarAsync<int>(c, "SELECT count(*)::int FROM pg_constraint WHERE conname IN ('fk_orders_tracking_link_id','fk_orders_campaign_id','fk_interactions_campaign','fk_expenses_campaign_id')"));

        await migrator.MigrateAsync();
        Assert.Equal(7, await ScalarAsync<int>(c, "SELECT count(*)::int FROM pg_tables WHERE schemaname = 'marketing'"));
        await ExecuteAsync(c, GrantsSql.Preflight);
    }
}
