CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"type" text NOT NULL,
	"parent_id" text,
	"role" text,
	"currency" text,
	"is_group" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"at" bigint NOT NULL,
	"user_id" text,
	"approved_by" text,
	"action" text NOT NULL,
	"entity" text,
	"entity_id" text,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "auth_account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "auth_session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "auth_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "auth_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "barcodes" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"item_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"barcode" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "branches" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_boxes" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"device_id" text,
	"kind" text NOT NULL,
	"currency" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"account_id" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_counts" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"shift_id" text NOT NULL,
	"kind" text NOT NULL,
	"cash_box_id" text NOT NULL,
	"currency" text NOT NULL,
	"counted" bigint NOT NULL,
	"expected" bigint NOT NULL,
	"variance" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"parent_id" text,
	"name_ar" text NOT NULL,
	"name_en" text,
	"sort" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change_log" (
	"server_seq" bigserial PRIMARY KEY NOT NULL,
	"change_id" text NOT NULL,
	"device_id" text NOT NULL,
	"local_seq" bigint NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"op" text NOT NULL,
	"payload" jsonb NOT NULL,
	"device_time" bigint NOT NULL,
	"received_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_credentials" (
	"device_id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" bigint NOT NULL,
	"revoked_at" bigint,
	"last_seen_at" bigint,
	"last_push_at" bigint,
	"last_pull_at" bigint,
	"last_acked_local_seq" bigint DEFAULT 0 NOT NULL,
	"pending_reported" bigint DEFAULT 0 NOT NULL,
	"app_version" text
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"default_warehouse_id" text,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"document_id" text NOT NULL,
	"line_no" bigint NOT NULL,
	"item_id" text,
	"unit_id" text,
	"qty_e3" bigint DEFAULT 0 NOT NULL,
	"factor_e3" bigint DEFAULT 1000 NOT NULL,
	"base_qty_e3" bigint DEFAULT 0 NOT NULL,
	"price_currency" text,
	"original_price_e4" bigint,
	"unit_price_e4" bigint DEFAULT 0 NOT NULL,
	"discount_kind" text,
	"discount_value" bigint,
	"line_discount" bigint DEFAULT 0 NOT NULL,
	"invoice_discount_share" bigint DEFAULT 0 NOT NULL,
	"net" bigint DEFAULT 0 NOT NULL,
	"tax_bps" bigint DEFAULT 0 NOT NULL,
	"tax" bigint DEFAULT 0 NOT NULL,
	"cost_usd" bigint DEFAULT 0 NOT NULL,
	"account_id" text,
	"party_id" text,
	"currency" text,
	"amount" bigint DEFAULT 0 NOT NULL,
	"system_qty_e3" bigint,
	"counted_qty_e3" bigint,
	"original_line_id" text,
	"batch_no" text,
	"expiry_date" bigint,
	"serial_no" text,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "document_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"document_id" text NOT NULL,
	"kind" text NOT NULL,
	"cash_box_id" text NOT NULL,
	"currency" text NOT NULL,
	"amount" bigint NOT NULL,
	"rate_e4" bigint NOT NULL,
	"usd" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"device_id" text NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"number" text,
	"doc_date" bigint NOT NULL,
	"posted_at" bigint,
	"party_id" text,
	"warehouse_id" text,
	"to_warehouse_id" text,
	"cash_box_id" text,
	"to_cash_box_id" text,
	"shift_id" text,
	"user_id" text NOT NULL,
	"original_document_id" text,
	"price_level_id" text,
	"currency" text NOT NULL,
	"rate_e4" bigint NOT NULL,
	"gross" bigint DEFAULT 0 NOT NULL,
	"line_discounts" bigint DEFAULT 0 NOT NULL,
	"invoice_discount" bigint DEFAULT 0 NOT NULL,
	"net" bigint DEFAULT 0 NOT NULL,
	"tax" bigint DEFAULT 0 NOT NULL,
	"rounding_adjustment" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"total_usd" bigint DEFAULT 0 NOT NULL,
	"settlement_rounding" bigint DEFAULT 0 NOT NULL,
	"settlement_rounding_usd" bigint DEFAULT 0 NOT NULL,
	"debt_currency" text,
	"debt_amount" bigint DEFAULT 0 NOT NULL,
	"debt_usd" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "enrolment_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"device_name" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"device_id" text
);
--> statement-breakpoint
CREATE TABLE "exchange_rates" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"kind" text NOT NULL,
	"rate_e4" bigint NOT NULL,
	"effective_at" bigint NOT NULL,
	"set_by" text NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "item_units" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"item_id" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text,
	"factor_e3" bigint NOT NULL,
	"is_base" boolean DEFAULT false NOT NULL,
	"sort" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text,
	"category_id" text,
	"tax_bps" bigint DEFAULT 0 NOT NULL,
	"min_qty_e3" bigint,
	"max_qty_e3" bigint,
	"active" boolean DEFAULT true NOT NULL,
	"track_batches" boolean DEFAULT false NOT NULL,
	"track_serials" boolean DEFAULT false NOT NULL,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"document_id" text,
	"entry_date" bigint NOT NULL,
	"rate_e4" bigint NOT NULL,
	"memo" text
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"entry_id" text NOT NULL,
	"line_no" bigint NOT NULL,
	"account_id" text NOT NULL,
	"party_id" text,
	"cash_box_id" text,
	"currency" text NOT NULL,
	"amount" bigint NOT NULL,
	"rate_e4" bigint NOT NULL,
	"usd" bigint NOT NULL,
	"entry_date" bigint NOT NULL,
	"memo" text
);
--> statement-breakpoint
CREATE TABLE "parties" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text,
	"kind" text NOT NULL,
	"phone" text,
	"address" text,
	"credit_limit_usd" bigint,
	"default_price_level_id" text,
	"default_currency" text,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_levels" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"sort" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prices" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"item_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"price_level_id" text NOT NULL,
	"currency" text NOT NULL,
	"price_e4" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" bigint NOT NULL,
	"count" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"key" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"permissions" jsonb NOT NULL,
	"max_discount_bps" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"key" text NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shifts" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"device_id" text NOT NULL,
	"user_id" text NOT NULL,
	"opened_at" bigint NOT NULL,
	"closed_at" bigint,
	"closed_by" text,
	"status" text NOT NULL,
	"rate_confirmed_e4" bigint
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"document_id" text NOT NULL,
	"line_id" text,
	"item_id" text NOT NULL,
	"warehouse_id" text NOT NULL,
	"qty_e3" bigint NOT NULL,
	"cost_usd" bigint NOT NULL,
	"doc_date" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_conflicts" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"kind" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"other_entity_id" text,
	"details" jsonb,
	"resolved_at" bigint,
	"resolved_by" text,
	"resolution" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"password_hash" text,
	"pin_hash" text,
	"role_id" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"locale" text DEFAULT 'ar' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "warehouses" (
	"id" text PRIMARY KEY NOT NULL,
	"branch_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"origin_device_id" text NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"server_seq" bigint,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_role_idx" ON "accounts" USING btree ("role");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "audit_log" USING btree ("action");--> statement-breakpoint
CREATE INDEX "barcodes_barcode_idx" ON "barcodes" USING btree ("barcode");--> statement-breakpoint
CREATE INDEX "barcodes_item_idx" ON "barcodes" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "cash_counts_shift_idx" ON "cash_counts" USING btree ("shift_id");--> statement-breakpoint
CREATE UNIQUE INDEX "change_log_change_idx" ON "change_log" USING btree ("change_id");--> statement-breakpoint
CREATE UNIQUE INDEX "change_log_device_seq_idx" ON "change_log" USING btree ("device_id","local_seq");--> statement-breakpoint
CREATE INDEX "change_log_entity_idx" ON "change_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_credentials_token_idx" ON "device_credentials" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "document_lines_doc_idx" ON "document_lines" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "document_lines_item_idx" ON "document_lines" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "document_payments_doc_idx" ON "document_payments" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "documents_type_date_idx" ON "documents" USING btree ("type","doc_date");--> statement-breakpoint
CREATE INDEX "documents_party_idx" ON "documents" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "documents_shift_idx" ON "documents" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "documents_number_idx" ON "documents" USING btree ("number");--> statement-breakpoint
CREATE INDEX "documents_status_idx" ON "documents" USING btree ("status");--> statement-breakpoint
CREATE INDEX "exchange_rates_effective_idx" ON "exchange_rates" USING btree ("kind","effective_at");--> statement-breakpoint
CREATE INDEX "item_units_item_idx" ON "item_units" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "items_code_idx" ON "items" USING btree ("code");--> statement-breakpoint
CREATE INDEX "items_category_idx" ON "items" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "journal_entries_doc_idx" ON "journal_entries" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "journal_entries_date_idx" ON "journal_entries" USING btree ("entry_date");--> statement-breakpoint
CREATE INDEX "journal_lines_entry_idx" ON "journal_lines" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account_idx" ON "journal_lines" USING btree ("account_id","entry_date");--> statement-breakpoint
CREATE INDEX "journal_lines_party_idx" ON "journal_lines" USING btree ("party_id");--> statement-breakpoint
CREATE INDEX "parties_code_idx" ON "parties" USING btree ("code");--> statement-breakpoint
CREATE INDEX "prices_item_idx" ON "prices" USING btree ("item_id","unit_id","price_level_id");--> statement-breakpoint
CREATE INDEX "settings_key_idx" ON "settings" USING btree ("key");--> statement-breakpoint
CREATE INDEX "shifts_device_idx" ON "shifts" USING btree ("device_id","status");--> statement-breakpoint
CREATE INDEX "stock_movements_item_idx" ON "stock_movements" USING btree ("item_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "stock_movements_doc_idx" ON "stock_movements" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "stock_movements_date_idx" ON "stock_movements" USING btree ("doc_date");--> statement-breakpoint
CREATE INDEX "users_username_idx" ON "users" USING btree ("username");