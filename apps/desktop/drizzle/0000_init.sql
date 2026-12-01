CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`type` text NOT NULL,
	`parent_id` text,
	`role` text,
	`currency` text,
	`is_group` integer DEFAULT false NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE INDEX `accounts_role_idx` ON `accounts` (`role`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`at` integer NOT NULL,
	`user_id` text,
	`approved_by` text,
	`action` text NOT NULL,
	`entity` text,
	`entity_id` text,
	`details` text
);
--> statement-breakpoint
CREATE INDEX `audit_log_at_idx` ON `audit_log` (`at`);--> statement-breakpoint
CREATE INDEX `audit_log_action_idx` ON `audit_log` (`action`);--> statement-breakpoint
CREATE TABLE `backups_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`path` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`ok` integer NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE TABLE `barcodes` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`item_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`barcode` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `barcodes_barcode_idx` ON `barcodes` (`barcode`);--> statement-breakpoint
CREATE INDEX `barcodes_item_idx` ON `barcodes` (`item_id`);--> statement-breakpoint
CREATE TABLE `branches` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cash_boxes` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`device_id` text,
	`kind` text NOT NULL,
	`currency` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`account_id` text NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cash_counts` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`shift_id` text NOT NULL,
	`kind` text NOT NULL,
	`cash_box_id` text NOT NULL,
	`currency` text NOT NULL,
	`counted` integer NOT NULL,
	`expected` integer NOT NULL,
	`variance` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cash_counts_shift_idx` ON `cash_counts` (`shift_id`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`parent_id` text,
	`name_ar` text NOT NULL,
	`name_en` text,
	`sort` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`default_warehouse_id` text,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `doc_counters` (
	`device_code` text NOT NULL,
	`type` text NOT NULL,
	`year` integer NOT NULL,
	`next` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_counters_key` ON `doc_counters` (`device_code`,`type`,`year`);--> statement-breakpoint
CREATE TABLE `document_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`document_id` text NOT NULL,
	`line_no` integer NOT NULL,
	`item_id` text,
	`unit_id` text,
	`qty_e3` integer DEFAULT 0 NOT NULL,
	`factor_e3` integer DEFAULT 1000 NOT NULL,
	`base_qty_e3` integer DEFAULT 0 NOT NULL,
	`price_currency` text,
	`original_price_e4` integer,
	`unit_price_e4` integer DEFAULT 0 NOT NULL,
	`discount_kind` text,
	`discount_value` integer,
	`line_discount` integer DEFAULT 0 NOT NULL,
	`invoice_discount_share` integer DEFAULT 0 NOT NULL,
	`net` integer DEFAULT 0 NOT NULL,
	`tax_bps` integer DEFAULT 0 NOT NULL,
	`tax` integer DEFAULT 0 NOT NULL,
	`cost_usd` integer DEFAULT 0 NOT NULL,
	`account_id` text,
	`party_id` text,
	`currency` text,
	`amount` integer DEFAULT 0 NOT NULL,
	`system_qty_e3` integer,
	`counted_qty_e3` integer,
	`original_line_id` text,
	`batch_no` text,
	`expiry_date` integer,
	`serial_no` text,
	`notes` text
);
--> statement-breakpoint
CREATE INDEX `document_lines_doc_idx` ON `document_lines` (`document_id`);--> statement-breakpoint
CREATE INDEX `document_lines_item_idx` ON `document_lines` (`item_id`);--> statement-breakpoint
CREATE TABLE `document_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`document_id` text NOT NULL,
	`kind` text NOT NULL,
	`cash_box_id` text NOT NULL,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`rate_e4` integer NOT NULL,
	`usd` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `document_payments_doc_idx` ON `document_payments` (`document_id`);--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`device_id` text NOT NULL,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`number` text,
	`doc_date` integer NOT NULL,
	`posted_at` integer,
	`party_id` text,
	`warehouse_id` text,
	`to_warehouse_id` text,
	`cash_box_id` text,
	`to_cash_box_id` text,
	`shift_id` text,
	`user_id` text NOT NULL,
	`original_document_id` text,
	`price_level_id` text,
	`currency` text NOT NULL,
	`rate_e4` integer NOT NULL,
	`gross` integer DEFAULT 0 NOT NULL,
	`line_discounts` integer DEFAULT 0 NOT NULL,
	`invoice_discount` integer DEFAULT 0 NOT NULL,
	`net` integer DEFAULT 0 NOT NULL,
	`tax` integer DEFAULT 0 NOT NULL,
	`rounding_adjustment` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`total_usd` integer DEFAULT 0 NOT NULL,
	`settlement_rounding` integer DEFAULT 0 NOT NULL,
	`settlement_rounding_usd` integer DEFAULT 0 NOT NULL,
	`debt_currency` text,
	`debt_amount` integer DEFAULT 0 NOT NULL,
	`debt_usd` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`data` text
);
--> statement-breakpoint
CREATE INDEX `documents_type_date_idx` ON `documents` (`type`,`doc_date`);--> statement-breakpoint
CREATE INDEX `documents_party_idx` ON `documents` (`party_id`);--> statement-breakpoint
CREATE INDEX `documents_shift_idx` ON `documents` (`shift_id`);--> statement-breakpoint
CREATE INDEX `documents_number_idx` ON `documents` (`number`);--> statement-breakpoint
CREATE INDEX `documents_status_idx` ON `documents` (`status`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`user_id` text NOT NULL,
	`label` text,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `drafts_type_idx` ON `drafts` (`type`);--> statement-breakpoint
CREATE TABLE `exchange_rates` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`kind` text NOT NULL,
	`rate_e4` integer NOT NULL,
	`effective_at` integer NOT NULL,
	`set_by` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE INDEX `exchange_rates_effective_idx` ON `exchange_rates` (`kind`,`effective_at`);--> statement-breakpoint
CREATE TABLE `item_cost_state` (
	`item_id` text NOT NULL,
	`qty_e3` integer NOT NULL,
	`value_usd` integer NOT NULL,
	`last_unit_cost_e4` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `item_cost_state_item` ON `item_cost_state` (`item_id`);--> statement-breakpoint
CREATE TABLE `item_units` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`item_id` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text,
	`factor_e3` integer NOT NULL,
	`is_base` integer DEFAULT false NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `item_units_item_idx` ON `item_units` (`item_id`);--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text,
	`category_id` text,
	`tax_bps` integer DEFAULT 0 NOT NULL,
	`min_qty_e3` integer,
	`max_qty_e3` integer,
	`active` integer DEFAULT true NOT NULL,
	`track_batches` integer DEFAULT false NOT NULL,
	`track_serials` integer DEFAULT false NOT NULL,
	`notes` text
);
--> statement-breakpoint
CREATE INDEX `items_code_idx` ON `items` (`code`);--> statement-breakpoint
CREATE INDEX `items_category_idx` ON `items` (`category_id`);--> statement-breakpoint
CREATE TABLE `journal_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`document_id` text,
	`entry_date` integer NOT NULL,
	`rate_e4` integer NOT NULL,
	`memo` text
);
--> statement-breakpoint
CREATE INDEX `journal_entries_doc_idx` ON `journal_entries` (`document_id`);--> statement-breakpoint
CREATE INDEX `journal_entries_date_idx` ON `journal_entries` (`entry_date`);--> statement-breakpoint
CREATE TABLE `journal_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`entry_id` text NOT NULL,
	`line_no` integer NOT NULL,
	`account_id` text NOT NULL,
	`party_id` text,
	`cash_box_id` text,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`rate_e4` integer NOT NULL,
	`usd` integer NOT NULL,
	`entry_date` integer NOT NULL,
	`memo` text
);
--> statement-breakpoint
CREATE INDEX `journal_lines_entry_idx` ON `journal_lines` (`entry_id`);--> statement-breakpoint
CREATE INDEX `journal_lines_account_idx` ON `journal_lines` (`account_id`,`entry_date`);--> statement-breakpoint
CREATE INDEX `journal_lines_party_idx` ON `journal_lines` (`party_id`);--> statement-breakpoint
CREATE TABLE `local_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `outbox` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`change_id` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`op` text NOT NULL,
	`payload` text NOT NULL,
	`device_time` integer NOT NULL,
	`pushed_at` integer,
	`server_seq` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbox_change_idx` ON `outbox` (`change_id`);--> statement-breakpoint
CREATE INDEX `outbox_pending_idx` ON `outbox` (`pushed_at`);--> statement-breakpoint
CREATE INDEX `outbox_entity_idx` ON `outbox` (`entity`,`entity_id`);--> statement-breakpoint
CREATE TABLE `parties` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text,
	`kind` text NOT NULL,
	`phone` text,
	`address` text,
	`credit_limit_usd` integer,
	`default_price_level_id` text,
	`default_currency` text,
	`notes` text,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE INDEX `parties_code_idx` ON `parties` (`code`);--> statement-breakpoint
CREATE TABLE `price_levels` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `prices` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`item_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`price_level_id` text NOT NULL,
	`currency` text NOT NULL,
	`price_e4` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `prices_item_idx` ON `prices` (`item_id`,`unit_id`,`price_level_id`);--> statement-breakpoint
CREATE TABLE `roles` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`key` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`permissions` text NOT NULL,
	`max_discount_bps` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`key` text NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `settings_key_idx` ON `settings` (`key`);--> statement-breakpoint
CREATE TABLE `shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`device_id` text NOT NULL,
	`user_id` text NOT NULL,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`closed_by` text,
	`status` text NOT NULL,
	`rate_confirmed_e4` integer
);
--> statement-breakpoint
CREATE INDEX `shifts_device_idx` ON `shifts` (`device_id`,`status`);--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`document_id` text NOT NULL,
	`line_id` text,
	`item_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`qty_e3` integer NOT NULL,
	`cost_usd` integer NOT NULL,
	`doc_date` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `stock_movements_item_idx` ON `stock_movements` (`item_id`,`warehouse_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_doc_idx` ON `stock_movements` (`document_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_date_idx` ON `stock_movements` (`doc_date`);--> statement-breakpoint
CREATE TABLE `sync_conflicts` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`kind` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`other_entity_id` text,
	`details` text,
	`resolved_at` integer,
	`resolved_by` text,
	`resolution` text
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`username` text NOT NULL,
	`display_name` text NOT NULL,
	`password_hash` text,
	`pin_hash` text,
	`role_id` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`locale` text DEFAULT 'ar' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `users_username_idx` ON `users` (`username`);--> statement-breakpoint
CREATE TABLE `warehouses` (
	`id` text PRIMARY KEY NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`origin_device_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer,
	`code` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
