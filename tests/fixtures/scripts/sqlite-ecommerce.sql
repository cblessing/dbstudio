-- Standard SQL queries for the embedded SQLite sample database.
-- Expected: Database Studio detects SQL, shows Run & Explain CodeLens on each
-- query, and executes cleanly against Local SQLite.

SELECT id, first_name, last_name, email, city, loyalty_tier
FROM customers
ORDER BY last_name, first_name;

SELECT o.id AS order_id, c.first_name || ' ' || c.last_name AS customer, o.status, o.total_amount
FROM orders o
JOIN customers c ON c.id = o.customer_id
ORDER BY o.order_date DESC;

SELECT id, sku, title, price, stock_quantity, rating
FROM products
WHERE stock_quantity > 0
ORDER BY price DESC;
