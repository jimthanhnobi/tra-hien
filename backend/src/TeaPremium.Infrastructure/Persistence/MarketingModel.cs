using Microsoft.EntityFrameworkCore;

namespace TeaPremium.Infrastructure.Persistence;

internal static class MarketingModel
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<Campaign>(b =>
        {
            b.ToTable("campaigns", "marketing", t =>
            {
                t.HasCheckConstraint("ck_campaigns_code", "code ~ '^[a-z0-9-]{3,40}$'");
                t.HasCheckConstraint("ck_campaigns_kind", "kind IN ('new_arrival','promotion','care','reactivation','content','other')");
                t.HasCheckConstraint("ck_campaigns_channel", "channel IN ('zalo_personal','zalo_oa','facebook','google_ads','sms','email','offline','other')");
                t.HasCheckConstraint("ck_campaigns_status", "status IN ('draft','active','completed','cancelled')");
                t.HasCheckConstraint("ck_campaigns_landing_path", "landing_path IS NULL OR landing_path ~ '^/'");
                t.HasCheckConstraint("ck_campaigns_budget_vnd", "budget_vnd IS NULL OR budget_vnd >= 0");
                t.HasCheckConstraint("ck_campaigns_dates", "starts_at IS NULL OR ends_at IS NULL OR ends_at >= starts_at");
            });
            b.HasKey(x => x.Id).HasName("pk_campaigns");
            b.Property(x => x.Id).HasColumnName("id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.Code).HasColumnName("code").HasColumnType("text").IsRequired();
            b.Property(x => x.Name).HasColumnName("name").HasColumnType("text").IsRequired();
            b.Property(x => x.Kind).HasColumnName("kind").HasColumnType("text").IsRequired();
            b.Property(x => x.Channel).HasColumnName("channel").HasColumnType("text").IsRequired();
            b.Property(x => x.Status).HasColumnName("status").HasColumnType("text").IsRequired().HasDefaultValueSql("'draft'");
            b.Property(x => x.MessageTemplate).HasColumnName("message_template").HasColumnType("text").IsRequired(false);
            b.Property(x => x.LandingPath).HasColumnName("landing_path").HasColumnType("text").IsRequired(false);
            b.Property(x => x.StartsAt).HasColumnName("starts_at").HasColumnType("timestamp with time zone").IsRequired(false);
            b.Property(x => x.EndsAt).HasColumnName("ends_at").HasColumnType("timestamp with time zone").IsRequired(false);
            b.Property(x => x.BudgetVnd).HasColumnName("budget_vnd").HasColumnType("bigint").IsRequired(false);
            b.Property(x => x.CreatedBy).HasColumnName("created_by").HasColumnType("uuid").IsRequired();
            b.Property(x => x.CreatedAt).HasColumnName("created_at").HasColumnType("timestamp with time zone").IsRequired().HasDefaultValueSql("now()");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at").HasColumnType("timestamp with time zone").IsRequired().HasDefaultValueSql("now()");
            b.Property(x => x.Version).HasColumnName("xmin").HasColumnType("xid").IsRowVersion();
            b.HasIndex(x => x.Code).IsUnique().HasDatabaseName("ux_campaigns_code").HasAnnotation("TeaPremium:UniqueConstraint", true);
        });

        builder.Entity<CampaignProduct>(b =>
        {
            b.ToTable("campaign_products", "marketing");
            b.HasKey(x => new { x.CampaignId, x.ProductId }).HasName("pk_campaign_products");
            b.Property(x => x.CampaignId).HasColumnName("campaign_id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.ProductId).HasColumnName("product_id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.HasOne<Campaign>().WithMany().HasForeignKey(x => x.CampaignId).HasConstraintName("fk_campaign_products_campaign_id").OnDelete(DeleteBehavior.Cascade);
            b.HasOne<Product>().WithMany().HasForeignKey(x => x.ProductId).HasConstraintName("fk_campaign_products_product_id").OnDelete(DeleteBehavior.NoAction);
        });

        builder.Entity<TrackingLink>(b =>
        {
            b.ToTable("tracking_links", "marketing", t =>
            {
                t.HasCheckConstraint("ck_tracking_links_code", "code ~ '^[A-Za-z0-9]{6,12}$'");
                t.HasCheckConstraint("ck_tracking_links_target_path", "target_path ~ '^/[^/]' OR target_path = '/'");
                t.HasCheckConstraint("ck_tracking_links_click_count", "click_count >= 0");
            });
            b.HasKey(x => x.Id).HasName("pk_tracking_links");
            b.Property(x => x.Id).HasColumnName("id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.Code).HasColumnName("code").HasColumnType("text").IsRequired();
            b.Property(x => x.TargetPath).HasColumnName("target_path").HasColumnType("text").IsRequired();
            b.Property(x => x.CampaignId).HasColumnName("campaign_id").HasColumnType("uuid").IsRequired(false);
            b.Property(x => x.CustomerId).HasColumnName("customer_id").HasColumnType("uuid").IsRequired(false);
            b.Property(x => x.Channel).HasColumnName("channel").HasColumnType("text").IsRequired(false);
            b.Property(x => x.Label).HasColumnName("label").HasColumnType("text").IsRequired(false);
            b.Property(x => x.ClickCount).HasColumnName("click_count").HasColumnType("integer").IsRequired().HasDefaultValueSql("0");
            b.Property(x => x.CreatedBy).HasColumnName("created_by").HasColumnType("uuid").IsRequired(false);
            b.Property(x => x.CreatedAt).HasColumnName("created_at").HasColumnType("timestamp with time zone").IsRequired().HasDefaultValueSql("now()");
            b.Property(x => x.ExpiresAt).HasColumnName("expires_at").HasColumnType("timestamp with time zone").IsRequired(false);
            b.HasIndex(x => x.Code).IsUnique().HasDatabaseName("ux_tracking_links_code").HasAnnotation("TeaPremium:UniqueConstraint", true);
            b.HasOne<Campaign>().WithMany().HasForeignKey(x => x.CampaignId).HasConstraintName("fk_tracking_links_campaign_id").OnDelete(DeleteBehavior.NoAction);
            b.HasOne<Customer>().WithMany().HasForeignKey(x => x.CustomerId).HasConstraintName("fk_tracking_links_customer_id").OnDelete(DeleteBehavior.NoAction);
            b.HasIndex(x => x.CampaignId).HasDatabaseName("ix_links_campaign");
        });

        builder.Entity<LinkClick>(b =>
        {
            b.ToTable("link_clicks", "marketing");
            b.HasKey(x => x.Id).HasName("pk_link_clicks");
            b.Property(x => x.Id).HasColumnName("id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.LinkId).HasColumnName("link_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.VisitorId).HasColumnName("visitor_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.ClickedAt).HasColumnName("clicked_at").HasColumnType("timestamp with time zone").IsRequired().HasDefaultValueSql("now()");
            b.Property(x => x.ReferrerHost).HasColumnName("referrer_host").HasColumnType("text").IsRequired(false);
            b.Property(x => x.IsBot).HasColumnName("is_bot").HasColumnType("boolean").IsRequired().HasDefaultValueSql("false");
            b.HasOne<TrackingLink>().WithMany().HasForeignKey(x => x.LinkId).HasConstraintName("fk_link_clicks_link_id").OnDelete(DeleteBehavior.Cascade);
            b.HasIndex(x => new { x.LinkId, x.ClickedAt }).HasDatabaseName("ix_clicks_link_time");
        });

        builder.Entity<CampaignRecipient>(b =>
        {
            b.ToTable("campaign_recipients", "marketing", t =>
            {
                t.HasCheckConstraint("ck_campaign_recipients_status", "status IN ('selected','sent','skipped')");
                t.HasCheckConstraint("ck_campaign_recipients_sent_at", "(status = 'sent') = (sent_at IS NOT NULL)");
            });
            b.HasKey(x => x.Id).HasName("pk_campaign_recipients");
            b.Property(x => x.Id).HasColumnName("id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.CampaignId).HasColumnName("campaign_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.CustomerId).HasColumnName("customer_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.TrackingLinkId).HasColumnName("tracking_link_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.Status).HasColumnName("status").HasColumnType("text").IsRequired().HasDefaultValueSql("'selected'");
            b.Property(x => x.SentAt).HasColumnName("sent_at").HasColumnType("timestamp with time zone").IsRequired(false);
            b.Property(x => x.SentBy).HasColumnName("sent_by").HasColumnType("uuid").IsRequired(false);
            b.Property(x => x.SkipReason).HasColumnName("skip_reason").HasColumnType("text").IsRequired(false);
            b.HasOne<Campaign>().WithMany().HasForeignKey(x => x.CampaignId).HasConstraintName("fk_campaign_recipients_campaign_id").OnDelete(DeleteBehavior.Cascade);
            b.HasOne<Customer>().WithMany().HasForeignKey(x => x.CustomerId).HasConstraintName("fk_campaign_recipients_customer_id").OnDelete(DeleteBehavior.NoAction);
            b.HasOne<TrackingLink>().WithMany().HasForeignKey(x => x.TrackingLinkId).HasConstraintName("fk_campaign_recipients_tracking_link_id").OnDelete(DeleteBehavior.NoAction);
            b.HasIndex(x => x.TrackingLinkId).IsUnique().HasDatabaseName("ux_campaign_recipients_tracking_link_id").HasAnnotation("TeaPremium:UniqueConstraint", true);
            b.HasIndex(x => new { x.CampaignId, x.CustomerId }).IsUnique().HasDatabaseName("ux_campaign_recipients_campaign_id_customer_id").HasAnnotation("TeaPremium:UniqueConstraint", true);
        });

        builder.Entity<ReferralCode>(b =>
        {
            b.ToTable("referral_codes", "marketing", t =>
            {
                t.HasCheckConstraint("ck_referral_codes_code", "code ~ '^[A-Z0-9]{6,10}$'");
            });
            b.HasKey(x => x.CustomerId).HasName("pk_referral_codes");
            b.Property(x => x.CustomerId).HasColumnName("customer_id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.Code).HasColumnName("code").HasColumnType("text").IsRequired();
            b.Property(x => x.IsActive).HasColumnName("is_active").HasColumnType("boolean").IsRequired().HasDefaultValueSql("true");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").HasColumnType("timestamp with time zone").IsRequired().HasDefaultValueSql("now()");
            b.HasOne<Customer>().WithMany().HasForeignKey(x => x.CustomerId).HasConstraintName("fk_referral_codes_customer_id").OnDelete(DeleteBehavior.Cascade);
            b.HasIndex(x => x.Code).IsUnique().HasDatabaseName("ux_referral_codes_code").HasAnnotation("TeaPremium:UniqueConstraint", true);
        });

        builder.Entity<Referral>(b =>
        {
            b.ToTable("referrals", "marketing", t =>
            {
                t.HasCheckConstraint("ck_referrals_welcome_discount_vnd", "welcome_discount_vnd >= 0");
                t.HasCheckConstraint("ck_referrals_status", "status IN ('pending','qualified','rewarded','rejected')");
                t.HasCheckConstraint("ck_referrals_not_self", "referrer_customer_id <> referee_customer_id");
            });
            b.HasKey(x => x.Id).HasName("pk_referrals");
            b.Property(x => x.Id).HasColumnName("id").HasColumnType("uuid").IsRequired().ValueGeneratedNever();
            b.Property(x => x.ReferrerCustomerId).HasColumnName("referrer_customer_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.RefereeCustomerId).HasColumnName("referee_customer_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.FirstOrderId).HasColumnName("first_order_id").HasColumnType("uuid").IsRequired();
            b.Property(x => x.WelcomeDiscountVnd).HasColumnName("welcome_discount_vnd").HasColumnType("bigint").IsRequired();
            b.Property(x => x.Status).HasColumnName("status").HasColumnType("text").IsRequired().HasDefaultValueSql("'pending'");
            b.Property(x => x.RejectReason).HasColumnName("reject_reason").HasColumnType("text").IsRequired(false);
            b.Property(x => x.RewardVoucherId).HasColumnName("reward_voucher_id").HasColumnType("uuid").IsRequired(false);
            b.Property(x => x.CreatedAt).HasColumnName("created_at").HasColumnType("timestamp with time zone").IsRequired().HasDefaultValueSql("now()");
            b.Property(x => x.QualifiedAt).HasColumnName("qualified_at").HasColumnType("timestamp with time zone").IsRequired(false);
            b.HasOne<Customer>().WithMany().HasForeignKey(x => x.ReferrerCustomerId).HasConstraintName("fk_referrals_referrer_customer_id").OnDelete(DeleteBehavior.NoAction);
            b.HasOne<Customer>().WithMany().HasForeignKey(x => x.RefereeCustomerId).HasConstraintName("fk_referrals_referee_customer_id").OnDelete(DeleteBehavior.NoAction);
            b.HasOne<Order>().WithMany().HasForeignKey(x => x.FirstOrderId).HasConstraintName("fk_referrals_first_order_id").OnDelete(DeleteBehavior.NoAction);
            b.HasOne<Voucher>().WithMany().HasForeignKey(x => x.RewardVoucherId).HasConstraintName("fk_referrals_reward_voucher_id").OnDelete(DeleteBehavior.NoAction);
            b.HasIndex(x => x.RefereeCustomerId).IsUnique().HasDatabaseName("ux_referrals_referee_customer_id").HasAnnotation("TeaPremium:UniqueConstraint", true);
            b.HasIndex(x => x.FirstOrderId).IsUnique().HasDatabaseName("ux_referrals_first_order_id").HasAnnotation("TeaPremium:UniqueConstraint", true);
            b.HasIndex(x => x.CreatedAt).HasDatabaseName("ix_referrals_pending").HasFilter("status = 'pending'");
        });

        // G03 / GAP-P5-02: 4 deferred foreign keys + finance.expenses partial campaign index.
        builder.Entity<Order>(b =>
        {
            b.HasOne<TrackingLink>().WithMany().HasForeignKey(x => x.TrackingLinkId).HasConstraintName("fk_orders_tracking_link_id").OnDelete(DeleteBehavior.NoAction);
            b.HasOne<Campaign>().WithMany().HasForeignKey(x => x.CampaignId).HasConstraintName("fk_orders_campaign_id").OnDelete(DeleteBehavior.NoAction);
        });

        builder.Entity<Interaction>(b =>
        {
            b.HasOne<Campaign>().WithMany().HasForeignKey(x => x.CampaignId).HasConstraintName("fk_interactions_campaign").OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<Expense>(b =>
        {
            b.HasOne<Campaign>().WithMany().HasForeignKey(x => x.CampaignId).HasConstraintName("fk_expenses_campaign_id").OnDelete(DeleteBehavior.NoAction);
            b.HasIndex(x => x.CampaignId).HasDatabaseName("ix_expenses_campaign").HasFilter("campaign_id IS NOT NULL");
        });
    }
}
