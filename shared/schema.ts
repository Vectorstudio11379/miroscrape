import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, boolean, real, jsonb, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const PERMISSIONS = [
  "dashboard",
  "scrape_jobs",
  "miroclean",
  "businesses",
  "zip_codes",
  "keyword_rules",
  "error_logs",
  "csv_enrichment",
  "api_keys",
  "admin_users",
] as const;

export type Permission = typeof PERMISSIONS[number];

export const ALL_PERMISSIONS: Permission[] = [...PERMISSIONS];

export const DEFAULT_TEAM_PERMISSIONS: Permission[] = [
  "dashboard",
  "scrape_jobs",
  "miroclean",
  "businesses",
  "zip_codes",
  "csv_enrichment",
  "error_logs",
];

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  role: text("role").notNull().default("team_member"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  email: text("email"),
  phone: text("phone"),
  company: text("company"),
  permissions: jsonb("permissions").$type<string[]>().default([]),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  role: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

export const accountRequests = pgTable("account_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  company: text("company"),
  username: text("username").notNull(),
  password: text("password").notNull(),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: varchar("reviewed_by"),
});

export const insertAccountRequestSchema = createInsertSchema(accountRequests).omit({
  id: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
  reviewedBy: true,
});

export type InsertAccountRequest = z.infer<typeof insertAccountRequestSchema>;
export type AccountRequest = typeof accountRequests.$inferSelect;

export const scrapeJobs = pgTable("scrape_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  zipCodes: text("zip_codes").array().notNull(),
  status: text("status").notNull().default("pending"),
  progress: integer("progress").notNull().default(0),
  totalZips: integer("total_zips").notNull().default(0),
  processedZips: integer("processed_zips").notNull().default(0),
  totalBusinessesScraped: integer("total_businesses_scraped").notNull().default(0),
  totalBusinessesCleaned: integer("total_businesses_cleaned").notNull().default(0),
  errors: jsonb("errors").default([]),
  searchQuery: text("search_query").notNull().default("businesses"),
  targetState: text("target_state"),
  excludeTypes: text("exclude_types"),
  keywordRuleId: varchar("keyword_rule_id"),
  concurrency: integer("concurrency").notNull().default(3),
  detailLimit: integer("detail_limit").notNull().default(10),
  provider: text("provider").notNull().default("apify_gp"),
  completedZips: text("completed_zips").array().default([]),
  failedZips: text("failed_zips").array().default([]),
  noResultZips: text("no_result_zips").array().default([]),
  zipsPerMinute: real("zips_per_minute"),
  checkpointZip: text("checkpoint_zip"),
  startedAt: timestamp("started_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
});

export const insertJobSchema = createInsertSchema(scrapeJobs).pick({
  userId: true,
  zipCodes: true,
  totalZips: true,
  searchQuery: true,
  targetState: true,
  excludeTypes: true,
  keywordRuleId: true,
  concurrency: true,
  provider: true,
});

export type InsertJob = z.infer<typeof insertJobSchema>;
export type ScrapeJob = typeof scrapeJobs.$inferSelect;

export const businesses = pgTable("businesses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  jobId: varchar("job_id").references(() => scrapeJobs.id).notNull(),
  businessName: text("business_name").notNull(),
  address: text("address"),
  city: text("city"),
  state: text("state"),
  zipCode: text("zip_code"),
  phone: text("phone"),
  website: text("website"),
  category: text("category"),
  googleVerified: boolean("google_verified").notNull().default(false),
  rating: real("rating"),
  reviewCount: integer("review_count"),
  contactName: text("contact_name"),
  email: text("email"),
  placeId: text("place_id"),
  businessStatus: text("business_status"),
  instagram: text("instagram"),
  facebook: text("facebook"),
  linkedin: text("linkedin"),
  notes: text("notes"),
  aiCategory: text("ai_category"),
  confidenceScore: integer("confidence_score"),
  dataQualityScore: integer("data_quality_score").notNull().default(0),
  isCleaned: boolean("is_cleaned").notNull().default(false),
  isDuplicate: boolean("is_duplicate").notNull().default(false),
  flagReason: text("flag_reason"),
  rawData: jsonb("raw_data"),
  customColumns: jsonb("custom_columns").$type<Record<string, string | null>>().default({}),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  index("businesses_job_id_idx").on(table.jobId),
  index("businesses_zip_code_idx").on(table.zipCode),
  index("businesses_name_idx").on(table.businessName),
]);

export const insertBusinessSchema = createInsertSchema(businesses).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertBusiness = z.infer<typeof insertBusinessSchema>;
export type Business = typeof businesses.$inferSelect;

export const errorLogs = pgTable("error_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  jobId: varchar("job_id").references(() => scrapeJobs.id).notNull(),
  zipCode: text("zip_code"),
  message: text("message").notNull(),
  type: text("type").notNull().default("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("error_logs_job_id_idx").on(table.jobId),
]);

export const insertErrorLogSchema = createInsertSchema(errorLogs).omit({
  id: true,
  createdAt: true,
});

export type InsertErrorLog = z.infer<typeof insertErrorLogSchema>;
export type ErrorLog = typeof errorLogs.$inferSelect;

export const keywordRules = pgTable("keyword_rules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  requiredKeywords: text("required_keywords"),
  blockedKeywords: text("blocked_keywords"),
  strongRequireKeywords: text("strong_require_keywords"),
  matchMode: text("match_mode").notNull().default("contains"),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertKeywordRuleSchema = createInsertSchema(keywordRules).omit({
  id: true,
  createdAt: true,
});

export type InsertKeywordRule = z.infer<typeof insertKeywordRuleSchema>;
export type KeywordRule = typeof keywordRules.$inferSelect;

export const apiKeys = pgTable("api_keys", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  userId: varchar("user_id").references(() => users.id).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertApiKeySchema = createInsertSchema(apiKeys).pick({
  name: true,
  userId: true,
});

export type InsertApiKey = z.infer<typeof insertApiKeySchema>;
export type ApiKey = typeof apiKeys.$inferSelect;

export const zipCodes = pgTable("zip_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  zip: varchar("zip", { length: 5 }).notNull(),
  state: varchar("state", { length: 2 }).notNull(),
  city: text("city"),
  county: text("county"),
}, (table) => [
  uniqueIndex("zip_codes_state_zip_idx").on(table.state, table.zip),
  index("zip_codes_state_idx").on(table.state),
]);

export const insertZipCodeSchema = createInsertSchema(zipCodes).omit({
  id: true,
});

export type InsertZipCode = z.infer<typeof insertZipCodeSchema>;
export type ZipCode = typeof zipCodes.$inferSelect;

export const enrichmentJobs = pgTable("enrichment_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(),
  state: varchar("state", { length: 2 }).notNull(),
  status: text("status").notNull().default("pending"),
  fileName: text("file_name").notNull(),
  totalRows: integer("total_rows").notNull().default(0),
  processedRows: integer("processed_rows").notNull().default(0),
  options: jsonb("options").$type<{
    fillZipCodes: boolean;
    findInstagram: boolean;
    findFacebook: boolean;
    findLinkedin: boolean;
    findDmName: boolean;
  }>().notNull(),
  results: jsonb("results").$type<{
    zipsFilled: number;
    zipNotFound: number;
    instagramFound: number;
    facebookFound: number;
    linkedinFound: number;
    dmNamesFound: number;
    needsReview: number;
  }>().default({ zipsFilled: 0, zipNotFound: 0, instagramFound: 0, facebookFound: 0, linkedinFound: 0, dmNamesFound: 0, needsReview: 0 }),
  rows: jsonb("rows").$type<EnrichmentRow[]>().default([]),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
}, (table) => [
  index("enrichment_jobs_user_id_idx").on(table.userId),
]);

export interface EnrichmentRow {
  businessName: string;
  phone: string;
  town: string;
  zipCode: string;
  email: string;
  dmName: string;
  website: string;
  instagram: string;
  facebook: string;
  linkedin: string;
  _meta?: {
    zipSource?: string;
    zipConfidence?: number;
    zipStatus?: "filled" | "existing" | "not_found" | "not_requested";
    zipReason?: string;
    igSource?: string;
    igConfidence?: number;
    igStatus?: "found" | "not_found" | "not_requested" | "existing";
    igReason?: string;
    fbSource?: string;
    fbConfidence?: number;
    fbStatus?: "found" | "not_found" | "not_requested" | "existing";
    fbReason?: string;
    liSource?: string;
    liConfidence?: number;
    liStatus?: "found" | "not_found" | "not_requested" | "existing";
    liReason?: string;
    dmSource?: string;
    dmConfidence?: number;
    dmStatus?: "found" | "not_found" | "not_requested" | "existing";
    dmReason?: string;
    needsReview?: boolean;
    reviewReason?: string;
  };
}

export const insertEnrichmentJobSchema = createInsertSchema(enrichmentJobs).omit({
  id: true,
  status: true,
  processedRows: true,
  results: true,
  rows: true,
  createdAt: true,
  completedAt: true,
});

export type InsertEnrichmentJob = z.infer<typeof insertEnrichmentJobSchema>;
export type EnrichmentJob = typeof enrichmentJobs.$inferSelect;
