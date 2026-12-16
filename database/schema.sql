  -- RestaurantOS - Multi-Tenant MySQL Schema (Laravel-Ready)
-- All monetary amounts are stored as exact integer paise (1 INR = 100 paise)
-- Tax rates are stored in basis points (e.g., 500 = 5.00%, 250 = 2.50%)

CREATE TABLE restaurants (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  owner_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  mobile VARCHAR(30) NOT NULL,
  address TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE subscription_plans (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NULL,
  monthly_price_paise BIGINT UNSIGNED NOT NULL,
  max_menu_items INT UNSIGNED NULL,
  max_operators INT UNSIGNED NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE subscriptions (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  plan_id VARCHAR(64) NOT NULL,
  plan_name_snapshot VARCHAR(100) NOT NULL,
  monthly_price_paise BIGINT UNSIGNED NOT NULL,
  max_menu_items INT UNSIGNED NULL,
  max_operators INT UNSIGNED NULL,
  status ENUM('active', 'trial', 'expired', 'suspended') NOT NULL DEFAULT 'active',
  starts_at TIMESTAMP NOT NULL,
  ends_at TIMESTAMP NOT NULL,
  last_payment_note VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_subscriptions_tenant (tenant_id),
  CONSTRAINT fk_subscriptions_tenant FOREIGN KEY (tenant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  CONSTRAINT fk_subscriptions_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE subscription_payments (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  subscription_id VARCHAR(64) NOT NULL,
  plan_name VARCHAR(100) NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  billing_months INT UNSIGNED NOT NULL DEFAULT 1,
  payment_method ENUM('upi', 'card', 'bank_transfer', 'cash') NOT NULL,
  period_start TIMESTAMP NOT NULL,
  period_end TIMESTAMP NOT NULL,
  recorded_by_user_id VARCHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sub_payments_tenant (tenant_id, created_at),
  CONSTRAINT fk_sub_payments_sub FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  role ENUM('owner', 'admin', 'operator') NOT NULL DEFAULT 'operator',
  password_hash VARCHAR(255) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email),
  INDEX idx_users_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tax_rates (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  name VARCHAR(80) NOT NULL,
  rate_bps INT UNSIGNED NOT NULL,
  cgst_bps INT UNSIGNED NOT NULL,
  sgst_bps INT UNSIGNED NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tax_rates_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE restaurant_settings (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  restaurant_name VARCHAR(160) NOT NULL,
  logo_url TEXT NULL,
  address TEXT NOT NULL,
  mobile VARCHAR(30) NOT NULL,
  email VARCHAR(160) NOT NULL,
  gstin VARCHAR(32) NULL,
  gst_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  tax_rate_id VARCHAR(64) NULL,
  invoice_prefix VARCHAR(24) NOT NULL DEFAULT 'INV',
  next_invoice_number INT UNSIGNED NOT NULL DEFAULT 1,
  invoice_padding TINYINT UNSIGNED NOT NULL DEFAULT 4,
  invoice_footer_message VARCHAR(255) NOT NULL DEFAULT 'Thank you for dining with us!',
  table_count TINYINT UNSIGNED NOT NULL DEFAULT 10,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_settings_tenant (tenant_id),
  CONSTRAINT fk_settings_tax_rate FOREIGN KEY (tax_rate_id) REFERENCES tax_rates(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE menu_categories (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NULL,
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_categories_tenant_order (tenant_id, is_active, display_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE menu_items (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  category_id VARCHAR(64) NOT NULL,
  name VARCHAR(140) NOT NULL,
  description VARCHAR(255) NULL,
  price_paise BIGINT UNSIGNED NOT NULL,
  food_type ENUM('veg', 'non_veg') NOT NULL DEFAULT 'veg',
  image_url TEXT NULL,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_items_tenant_cat (tenant_id, category_id, is_active),
  CONSTRAINT fk_items_category FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE table_orders (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  table_number TINYINT UNSIGNED NOT NULL,
  table_label VARCHAR(40) NOT NULL,
  items JSON NOT NULL,
  customer_name VARCHAR(120) NULL,
  customer_mobile VARCHAR(24) NULL,
  discount_type ENUM('flat', 'percent') NOT NULL DEFAULT 'flat',
  discount_value VARCHAR(24) NOT NULL DEFAULT '',
  additional_charges_value VARCHAR(24) NOT NULL DEFAULT '',
  updated_by_name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_table_orders_tenant_table (tenant_id, table_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE invoices (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  invoice_number VARCHAR(64) NOT NULL,
  table_number TINYINT UNSIGNED NULL,
  table_label VARCHAR(40) NULL,
  created_by_user_id VARCHAR(64) NULL,
  customer_name VARCHAR(120) NULL,
  customer_mobile VARCHAR(24) NULL,
  subtotal_paise BIGINT UNSIGNED NOT NULL,
  discount_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  additional_charges_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  taxable_amount_paise BIGINT UNSIGNED NOT NULL,
  gst_rate_bps INT UNSIGNED NOT NULL DEFAULT 0,
  cgst_bps INT UNSIGNED NOT NULL DEFAULT 0,
  sgst_bps INT UNSIGNED NOT NULL DEFAULT 0,
  cgst_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  sgst_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  total_tax_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  grand_total_paise BIGINT UNSIGNED NOT NULL,
  status ENUM('finalized') NOT NULL DEFAULT 'finalized',
  idempotency_key VARCHAR(96) NOT NULL,
  restaurant_snapshot JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_invoices_tenant_number (tenant_id, invoice_number),
  UNIQUE KEY uq_invoices_tenant_idempotency (tenant_id, idempotency_key),
  INDEX idx_invoices_tenant_created (tenant_id, created_at),
  INDEX idx_invoices_customer_mobile (tenant_id, customer_mobile),
  CONSTRAINT fk_invoices_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE invoice_items (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  invoice_id VARCHAR(64) NOT NULL,
  menu_item_id VARCHAR(64) NULL,
  item_name_snapshot VARCHAR(140) NOT NULL,
  food_type_snapshot ENUM('veg', 'non_veg') NOT NULL DEFAULT 'veg',
  unit_price_paise BIGINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  line_total_paise BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_invoice_items_invoice (tenant_id, invoice_id),
  CONSTRAINT fk_invoice_items_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  CONSTRAINT fk_invoice_items_menu FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE invoice_payments (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  invoice_id VARCHAR(64) NOT NULL,
  payment_method ENUM('cash', 'upi', 'card') NOT NULL,
  payment_status ENUM('paid', 'pending', 'failed') NOT NULL DEFAULT 'paid',
  amount_paise BIGINT UNSIGNED NOT NULL,
  paid_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_payments_invoice (tenant_id, invoice_id),
  INDEX idx_payments_method (tenant_id, payment_method),
  CONSTRAINT fk_payments_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NULL,
  user_name VARCHAR(120) NOT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_tenant_created (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
