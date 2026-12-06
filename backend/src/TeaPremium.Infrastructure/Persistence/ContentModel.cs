using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace TeaPremium.Infrastructure.Persistence;

internal static class ContentModel
{
    private const string SlugCheck = "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'";

    internal static void Configure(ModelBuilder model)
    {
        model.Entity<ArticleCategory>(b =>
        {
            b.ToTable("article_categories", "content", t => t.HasCheckConstraint("ck_article_categories_slug", SlugCheck));
            Identity(b, "article_categories");
            b.Property(x => x.SortOrder).HasDefaultValue(0);
        });
        model.Entity<ContentAuthor>(b =>
        {
            b.ToTable("authors", "content", t =>
            {
                t.HasCheckConstraint("ck_authors_slug", SlugCheck);
                t.HasCheckConstraint("ck_authors_status", "status IN ('draft','published')");
            });
            Identity(b, "authors");
            b.HasIndex(x => x.StaffId).IsUnique().HasDatabaseName("ux_authors_staff_id");
            b.HasOne<MediaAsset>().WithMany().HasForeignKey(x => x.AvatarMediaId);
            b.Property(x => x.Status).HasDefaultValue("draft");
            b.Property(x => x.CreatedAt).HasDefaultValueSql("now()");
            b.Property(x => x.UpdatedAt).HasDefaultValueSql("now()");
        });
        model.Entity<Article>(b =>
        {
            b.ToTable("articles", "content", t =>
            {
                t.HasCheckConstraint("ck_articles_slug", SlugCheck);
                t.HasCheckConstraint("ck_articles_status", "status IN ('draft','in_review','published','archived')");
                t.HasCheckConstraint("ck_articles_published", "status <> 'published' OR published_at IS NOT NULL");
            });
            Identity(b, "articles");
            b.Property(x => x.ContentJson).HasColumnType("jsonb");
            b.Property(x => x.Status).HasDefaultValue("draft");
            b.Property(x => x.SearchText).HasDefaultValue("");
            b.Property(x => x.RobotsNoindex).HasDefaultValue(false);
            b.Property(x => x.CreatedAt).HasDefaultValueSql("now()");
            b.Property(x => x.UpdatedAt).HasDefaultValueSql("now()");
            b.HasOne<ArticleCategory>().WithMany().HasForeignKey(x => x.CategoryId);
            b.HasOne<ContentAuthor>().WithMany().HasForeignKey(x => x.AuthorId).OnDelete(DeleteBehavior.NoAction);
            b.HasOne<MediaAsset>().WithMany().HasForeignKey(x => x.CoverMediaId);
            b.HasOne<MediaAsset>().WithMany().HasForeignKey(x => x.OgMediaId);
            b.HasIndex(x => new { x.Status, x.PublishedAt }).HasDatabaseName("ix_articles_status_pub").IsDescending(false, true);
            b.HasIndex(x => x.SearchText).HasDatabaseName("ix_articles_search").HasMethod("gin").HasOperators("gin_trgm_ops");
        });
        model.Entity<ArticleLink>(b =>
        {
            b.ToTable("article_links", "content", t => t.HasCheckConstraint("ck_article_links_target_type",
                "target_type IN ('product','material','artisan','category','product_type')"));
            b.HasKey(x => new { x.ArticleId, x.TargetType, x.TargetId }).HasName("pk_article_links");
            b.HasOne<Article>().WithMany().HasForeignKey(x => x.ArticleId).OnDelete(DeleteBehavior.Cascade);
            b.Property(x => x.SortOrder).HasDefaultValue(0);
            b.HasIndex(x => new { x.TargetType, x.TargetId }).HasDatabaseName("ix_article_links_target");
        });
        model.Entity<ContentPage>(b =>
        {
            b.ToTable("pages", "content", t =>
            {
                t.HasCheckConstraint("ck_pages_slug", SlugCheck);
                t.HasCheckConstraint("ck_pages_kind", "kind IN ('about','policy_return','policy_shipping','policy_payment','policy_privacy','terms','custom')");
                t.HasCheckConstraint("ck_pages_status", "status IN ('draft','published')");
            });
            Identity(b, "pages");
            b.Property(x => x.ContentJson).HasColumnType("jsonb");
            b.Property(x => x.Status).HasDefaultValue("draft");
            b.Property(x => x.UpdatedAt).HasDefaultValueSql("now()");
            b.HasIndex(x => x.Kind).HasDatabaseName("ux_pages_kind").IsUnique().HasFilter("kind <> 'custom'");
        });
        model.Entity<LandingPage>(b =>
        {
            b.ToTable("landing_pages", "content", t =>
            {
                t.HasCheckConstraint("ck_landing_pages_slug", SlugCheck);
                t.HasCheckConstraint("ck_landing_pages_status", "status IN ('draft','published','archived')");
            });
            Identity(b, "landing_pages");
            b.Property(x => x.IntroJson).HasColumnType("jsonb");
            b.Property(x => x.BodyJson).HasColumnType("jsonb");
            b.Property(x => x.Filter).HasColumnType("jsonb");
            b.HasOne<MediaAsset>().WithMany().HasForeignKey(x => x.CoverMediaId);
            b.Property(x => x.Status).HasDefaultValue("draft");
            b.Property(x => x.RobotsNoindex).HasDefaultValue(false);
            b.Property(x => x.CreatedAt).HasDefaultValueSql("now()");
            b.Property(x => x.UpdatedAt).HasDefaultValueSql("now()");
        });
        model.Entity<NotFoundLog>(b =>
        {
            b.ToTable("not_found_logs", "content");
            b.HasKey(x => x.Path).HasName("not_found_logs_pkey");
            b.Property(x => x.Hits).HasDefaultValue(0L);
            b.Property(x => x.BotHits).HasDefaultValue(0L);
            b.Property(x => x.FirstSeenAt).HasDefaultValueSql("now()");
            b.Property(x => x.LastSeenAt).HasDefaultValueSql("now()");
            b.Property(x => x.Resolved).HasDefaultValue(false);
            b.HasIndex(x => x.Hits)
                .HasDatabaseName("ix_not_found_hits")
                .IsDescending()
                .HasFilter("NOT resolved");
        });
    }

    private static void Identity<TEntity>(EntityTypeBuilder<TEntity> builder, string table) where TEntity : class
    {
        builder.HasKey("Id").HasName("pk_" + table);
        builder.Property<Guid>("Id").ValueGeneratedNever();
        builder.HasIndex("Slug").IsUnique().HasDatabaseName("ux_" + table + "_slug");
        builder.Property<uint>("Version").HasColumnName("xmin").HasColumnType("xid").IsRowVersion();
    }
}
