SELECT
    (SELECT count(*) FROM sales.orders) AS orders,
    (SELECT count(*) FROM crm.customers) AS customers,
    (SELECT coalesce(sum(on_hand), 0) FROM inventory.stock_levels) AS stock_on_hand;
