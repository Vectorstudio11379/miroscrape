import {
  type User, type InsertUser,
  type ScrapeJob, type InsertJob,
  type Business, type InsertBusiness,
  type ErrorLog, type InsertErrorLog,
  type ApiKey, type InsertApiKey,
  type KeywordRule, type InsertKeywordRule,
  type AccountRequest, type InsertAccountRequest,
  type ZipCode, type InsertZipCode,
  type EnrichmentJob,
  users, scrapeJobs, businesses, errorLogs, apiKeys, keywordRules, accountRequests, zipCodes, enrichmentJobs
} from "@shared/schema";
import { db } from "./db";
import { eq, and, asc, desc, sql, ilike, gte, lte, inArray } from "drizzle-orm";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, data: Partial<User>): Promise<User | undefined>;

  createJob(job: InsertJob): Promise<ScrapeJob>;
  getJob(id: string): Promise<ScrapeJob | undefined>;
  getJobs(): Promise<ScrapeJob[]>;
  updateJob(id: string, data: Partial<ScrapeJob>): Promise<ScrapeJob | undefined>;
  deleteJob(id: string): Promise<void>;

  createBusiness(business: InsertBusiness): Promise<Business>;
  createBusinesses(businessList: InsertBusiness[]): Promise<Business[]>;
  getBusinessesByJob(jobId: string, page?: number, limit?: number): Promise<{ data: Business[]; total: number }>;
  getBusinesses(filters: {
    jobId?: string;
    zipCode?: string;
    verified?: boolean;
    isDuplicate?: boolean;
    isCleaned?: boolean;
    flagReason?: string;
    search?: string;
    page?: number;
    limit?: number;
    sortBy?: string;
  }): Promise<{ data: Business[]; total: number }>;
  getBusinessById(id: string): Promise<Business | undefined>;
  updateBusiness(id: string, data: Partial<Business>): Promise<Business | undefined>;
  getCleanedBusinessesByJob(jobId: string): Promise<Business[]>;
  getAllBusinesses(): Promise<Business[]>;
  getAllBusinessesByJob(jobId: string): Promise<Business[]>;
  getUncleanedBusinessesByJob(jobId: string): Promise<Business[]>;
  countBusinessesByJob(jobId: string): Promise<number>;
  getFlaggedBusinessesByJob(jobId: string): Promise<{ reason: string; count: number; items: Business[] }[]>;
  deleteFlaggedByReason(jobId: string, reason: string): Promise<number>;
  deleteBusiness(id: string): Promise<void>;
  unflagBusiness(id: string): Promise<Business | undefined>;

  createErrorLog(log: InsertErrorLog): Promise<ErrorLog>;
  getErrorLogsByJob(jobId: string, page?: number, limit?: number): Promise<{ data: ErrorLog[]; total: number }>;
  getRejectionCountByJob(jobId: string): Promise<number>;

  getDashboardStats(): Promise<{
    totalJobs: number;
    activeJobs: number;
    totalBusinesses: number;
    cleanedBusinesses: number;
    duplicates: number;
  }>;

  createApiKey(apiKey: InsertApiKey & { key: string }): Promise<ApiKey>;
  getApiKeys(userId?: string): Promise<ApiKey[]>;
  getApiKeyByKey(key: string): Promise<ApiKey | undefined>;
  updateApiKey(id: string, data: Partial<ApiKey>): Promise<ApiKey | undefined>;
  deleteApiKey(id: string): Promise<void>;

  getJobsByStatus(status: string): Promise<ScrapeJob[]>;
  businessExists(jobId: string, businessName: string, address: string, placeId?: string | null): Promise<boolean>;

  getKeywordRules(): Promise<KeywordRule[]>;
  getKeywordRule(id: string): Promise<KeywordRule | undefined>;
  createKeywordRule(rule: InsertKeywordRule): Promise<KeywordRule>;
  updateKeywordRule(id: string, data: Partial<KeywordRule>): Promise<KeywordRule | undefined>;
  deleteKeywordRule(id: string): Promise<void>;
  getJobsByKeywordRule(ruleId: string): Promise<number>;

  getUsers(): Promise<User[]>;
  deleteUser(id: string): Promise<void>;

  createAccountRequest(request: InsertAccountRequest): Promise<AccountRequest>;
  getAccountRequests(): Promise<AccountRequest[]>;
  getAccountRequest(id: string): Promise<AccountRequest | undefined>;
  updateAccountRequest(id: string, data: Partial<AccountRequest>): Promise<AccountRequest | undefined>;

  getZipCodesByState(state: string): Promise<ZipCode[]>;
  getZipCodeStates(): Promise<{ state: string; count: number }[]>;
  getZipCodesCount(): Promise<number>;
  createZipCode(zipCode: InsertZipCode): Promise<ZipCode>;
  createZipCodes(zipCodeList: InsertZipCode[]): Promise<void>;
  replaceAllZipCodes(zipCodeList: InsertZipCode[]): Promise<void>;
  deleteZipCode(id: string): Promise<void>;

  createEnrichmentJob(job: Partial<EnrichmentJob>): Promise<EnrichmentJob>;
  getEnrichmentJob(id: string): Promise<EnrichmentJob | undefined>;
  getEnrichmentJobs(userId?: string): Promise<EnrichmentJob[]>;
  updateEnrichmentJob(id: string, data: Partial<EnrichmentJob>): Promise<EnrichmentJob | undefined>;
  deleteEnrichmentJob(id: string): Promise<void>;

  findGlobalDuplicates(items: { businessName: string; address: string; phone: string; placeId?: string }[]): Promise<Set<number>>;
  deleteBusinessesByJob(jobId: string): Promise<number>;
}

export class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(ilike(users.username, username));
    return user;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values(insertUser).returning();
    return user;
  }

  async updateUser(id: string, data: Partial<User>): Promise<User | undefined> {
    const [updated] = await db.update(users).set(data).where(eq(users.id, id)).returning();
    return updated;
  }

  async createJob(job: InsertJob): Promise<ScrapeJob> {
    const [created] = await db.insert(scrapeJobs).values(job).returning();
    return created;
  }

  async getJob(id: string): Promise<ScrapeJob | undefined> {
    const [job] = await db.select().from(scrapeJobs).where(eq(scrapeJobs.id, id));
    return job;
  }

  async getJobs(): Promise<ScrapeJob[]> {
    return db.select().from(scrapeJobs).orderBy(desc(scrapeJobs.createdAt));
  }

  async updateJob(id: string, data: Partial<ScrapeJob>): Promise<ScrapeJob | undefined> {
    const [updated] = await db.update(scrapeJobs).set(data).where(eq(scrapeJobs.id, id)).returning();
    return updated;
  }

  async deleteJob(id: string): Promise<void> {
    await db.delete(errorLogs).where(eq(errorLogs.jobId, id));
    await db.delete(businesses).where(eq(businesses.jobId, id));
    await db.delete(scrapeJobs).where(eq(scrapeJobs.id, id));
  }

  async createBusiness(business: InsertBusiness): Promise<Business> {
    const [created] = await db.insert(businesses).values(business).returning();
    return created;
  }

  async createBusinesses(businessList: InsertBusiness[]): Promise<Business[]> {
    if (businessList.length === 0) return [];
    return db.insert(businesses).values(businessList).returning();
  }

  async getBusinessesByJob(jobId: string, page = 1, limit = 50): Promise<{ data: Business[]; total: number }> {
    const offset = (page - 1) * limit;
    const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(businesses).where(eq(businesses.jobId, jobId));
    const data = await db.select().from(businesses)
      .where(eq(businesses.jobId, jobId))
      .orderBy(desc(businesses.createdAt), desc(businesses.id))
      .limit(limit).offset(offset);
    return { data, total: Number(countResult.count) };
  }

  async getBusinesses(filters: {
    jobId?: string;
    zipCode?: string;
    verified?: boolean;
    isDuplicate?: boolean;
    isCleaned?: boolean;
    flagReason?: string;
    search?: string;
    page?: number;
    limit?: number;
    sortBy?: string;
  }): Promise<{ data: Business[]; total: number }> {
    const conditions = [];
    if (filters.jobId) conditions.push(eq(businesses.jobId, filters.jobId));
    if (filters.zipCode) conditions.push(eq(businesses.zipCode, filters.zipCode));
    if (filters.verified !== undefined) conditions.push(eq(businesses.googleVerified, filters.verified));
    if (filters.isDuplicate !== undefined) conditions.push(eq(businesses.isDuplicate, filters.isDuplicate));
    if (filters.isCleaned !== undefined) conditions.push(eq(businesses.isCleaned, filters.isCleaned));
    if (filters.flagReason) conditions.push(eq(businesses.flagReason, filters.flagReason));
    if (filters.search) conditions.push(ilike(businesses.businessName, `%${filters.search}%`));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const page = filters.page || 1;
    const limit = filters.limit || 250;
    const offset = (page - 1) * limit;

    const orderCols = filters.sortBy === "zipCode"
      ? [asc(businesses.zipCode), asc(businesses.businessName)]
      : [desc(businesses.createdAt), desc(businesses.id)];

    const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(businesses).where(whereClause);
    const data = await db.select().from(businesses)
      .where(whereClause)
      .orderBy(...orderCols)
      .limit(limit).offset(offset);

    return { data, total: Number(countResult.count) };
  }

  async getBusinessById(id: string): Promise<Business | undefined> {
    const [biz] = await db.select().from(businesses).where(eq(businesses.id, id));
    return biz;
  }

  async updateBusiness(id: string, data: Partial<Business>): Promise<Business | undefined> {
    const [updated] = await db.update(businesses)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(businesses.id, id))
      .returning();
    return updated;
  }

  async getCleanedBusinessesByJob(jobId: string): Promise<Business[]> {
    return db.select().from(businesses)
      .where(and(eq(businesses.jobId, jobId), eq(businesses.isCleaned, true), eq(businesses.isDuplicate, false)));
  }

  async getAllBusinesses(): Promise<Business[]> {
    return db.select().from(businesses)
      .where(eq(businesses.isDuplicate, false))
      .orderBy(desc(businesses.createdAt));
  }

  async getAllBusinessesByJob(jobId: string): Promise<Business[]> {
    return db.select().from(businesses)
      .where(and(eq(businesses.jobId, jobId), eq(businesses.isDuplicate, false)));
  }

  async getUncleanedBusinessesByJob(jobId: string): Promise<Business[]> {
    return db.select().from(businesses)
      .where(and(eq(businesses.jobId, jobId), eq(businesses.isCleaned, false)));
  }

  async countBusinessesByJob(jobId: string): Promise<number> {
    const [result] = await db.select({ count: sql<number>`count(*)` }).from(businesses).where(eq(businesses.jobId, jobId));
    return Number(result.count);
  }

  async getFlaggedBusinessesByJob(jobId: string): Promise<{ reason: string; count: number; items: Business[] }[]> {
    const flagged = await db.select().from(businesses)
      .where(and(
        eq(businesses.jobId, jobId),
        eq(businesses.isDuplicate, true),
        sql`${businesses.flagReason} IS NOT NULL`
      ))
      .orderBy(businesses.flagReason, businesses.businessName);

    const groups: Record<string, Business[]> = {};
    for (const biz of flagged) {
      const reason = biz.flagReason || "unknown";
      if (!groups[reason]) groups[reason] = [];
      groups[reason].push(biz);
    }

    return Object.entries(groups).map(([reason, items]) => ({
      reason,
      count: items.length,
      items,
    }));
  }

  async deleteFlaggedByReason(jobId: string, reason: string): Promise<number> {
    const result = await db.delete(businesses)
      .where(and(
        eq(businesses.jobId, jobId),
        eq(businesses.isDuplicate, true),
        eq(businesses.flagReason, reason)
      ))
      .returning();
    return result.length;
  }

  async deleteBusiness(id: string): Promise<void> {
    await db.delete(businesses).where(eq(businesses.id, id));
  }

  async unflagBusiness(id: string): Promise<Business | undefined> {
    const [updated] = await db.update(businesses)
      .set({ isDuplicate: false, flagReason: null, updatedAt: new Date() })
      .where(eq(businesses.id, id))
      .returning();
    return updated;
  }

  async createErrorLog(log: InsertErrorLog): Promise<ErrorLog> {
    const [created] = await db.insert(errorLogs).values(log).returning();
    return created;
  }

  async getRejectionCountByJob(jobId: string): Promise<number> {
    const [result] = await db.select({ count: sql<number>`count(*)` }).from(errorLogs)
      .where(and(eq(errorLogs.jobId, jobId), eq(errorLogs.type, "rejection")));
    return Number(result.count);
  }

  async getErrorLogsByJob(jobId: string, page = 1, limit = 50): Promise<{ data: ErrorLog[]; total: number }> {
    const offset = (page - 1) * limit;
    const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(errorLogs).where(eq(errorLogs.jobId, jobId));
    const data = await db.select().from(errorLogs)
      .where(eq(errorLogs.jobId, jobId))
      .orderBy(desc(errorLogs.createdAt))
      .limit(limit).offset(offset);
    return { data, total: Number(countResult.count) };
  }

  async getDashboardStats(): Promise<{
    totalJobs: number;
    activeJobs: number;
    totalBusinesses: number;
    cleanedBusinesses: number;
    duplicates: number;
  }> {
    const [jobCount] = await db.select({ count: sql<number>`count(*)` }).from(scrapeJobs);
    const [activeCount] = await db.select({ count: sql<number>`count(*)` }).from(scrapeJobs)
      .where(eq(scrapeJobs.status, "processing"));
    const [bizCount] = await db.select({ count: sql<number>`count(*)` }).from(businesses);
    const [cleanedCount] = await db.select({ count: sql<number>`count(*)` }).from(businesses)
      .where(eq(businesses.isCleaned, true));
    const [dupCount] = await db.select({ count: sql<number>`count(*)` }).from(businesses)
      .where(eq(businesses.isDuplicate, true));
    return {
      totalJobs: Number(jobCount.count),
      activeJobs: Number(activeCount.count),
      totalBusinesses: Number(bizCount.count),
      cleanedBusinesses: Number(cleanedCount.count),
      duplicates: Number(dupCount.count),
    };
  }

  async createApiKey(apiKey: InsertApiKey & { key: string }): Promise<ApiKey> {
    const [created] = await db.insert(apiKeys).values(apiKey).returning();
    return created;
  }

  async getApiKeys(userId?: string): Promise<ApiKey[]> {
    if (userId) {
      return db.select().from(apiKeys).where(eq(apiKeys.userId, userId)).orderBy(desc(apiKeys.createdAt));
    }
    return db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt));
  }

  async getApiKeyByKey(key: string): Promise<ApiKey | undefined> {
    const [found] = await db.select().from(apiKeys).where(eq(apiKeys.key, key));
    return found;
  }

  async updateApiKey(id: string, data: Partial<ApiKey>): Promise<ApiKey | undefined> {
    const [updated] = await db.update(apiKeys).set(data).where(eq(apiKeys.id, id)).returning();
    return updated;
  }

  async deleteApiKey(id: string): Promise<void> {
    await db.delete(apiKeys).where(eq(apiKeys.id, id));
  }

  async getJobsByStatus(status: string): Promise<ScrapeJob[]> {
    return db.select().from(scrapeJobs).where(eq(scrapeJobs.status, status));
  }

  async getKeywordRules(): Promise<KeywordRule[]> {
    return db.select().from(keywordRules).orderBy(desc(keywordRules.createdAt));
  }

  async getKeywordRule(id: string): Promise<KeywordRule | undefined> {
    const [rule] = await db.select().from(keywordRules).where(eq(keywordRules.id, id));
    return rule;
  }

  async createKeywordRule(rule: InsertKeywordRule): Promise<KeywordRule> {
    const [created] = await db.insert(keywordRules).values(rule).returning();
    return created;
  }

  async updateKeywordRule(id: string, data: Partial<KeywordRule>): Promise<KeywordRule | undefined> {
    const [updated] = await db.update(keywordRules).set(data).where(eq(keywordRules.id, id)).returning();
    return updated;
  }

  async deleteKeywordRule(id: string): Promise<void> {
    await db.delete(keywordRules).where(eq(keywordRules.id, id));
  }

  async getJobsByKeywordRule(ruleId: string): Promise<number> {
    const [result] = await db.select({ count: sql<number>`count(*)` })
      .from(scrapeJobs)
      .where(eq(scrapeJobs.keywordRuleId, ruleId));
    return Number(result.count);
  }

  async businessExists(jobId: string, businessName: string, address: string, placeId?: string | null): Promise<boolean> {
    if (placeId) {
      const [byPlace] = await db.select({ count: sql<number>`count(*)` })
        .from(businesses)
        .where(and(
          eq(businesses.jobId, jobId),
          eq(businesses.placeId, placeId)
        ));
      if (Number(byPlace.count) > 0) return true;
    }
    const [result] = await db.select({ count: sql<number>`count(*)` })
      .from(businesses)
      .where(and(
        eq(businesses.jobId, jobId),
        eq(businesses.businessName, businessName),
        eq(businesses.address, address)
      ));
    return Number(result.count) > 0;
  }

  async getUsers(): Promise<User[]> {
    return db.select().from(users).orderBy(desc(users.role));
  }

  async deleteUser(id: string): Promise<void> {
    await db.delete(users).where(eq(users.id, id));
  }

  async createAccountRequest(request: InsertAccountRequest): Promise<AccountRequest> {
    const [created] = await db.insert(accountRequests).values(request).returning();
    return created;
  }

  async getAccountRequests(): Promise<AccountRequest[]> {
    return db.select().from(accountRequests).orderBy(desc(accountRequests.createdAt));
  }

  async getAccountRequest(id: string): Promise<AccountRequest | undefined> {
    const [request] = await db.select().from(accountRequests).where(eq(accountRequests.id, id));
    return request;
  }

  async updateAccountRequest(id: string, data: Partial<AccountRequest>): Promise<AccountRequest | undefined> {
    const [updated] = await db.update(accountRequests).set(data).where(eq(accountRequests.id, id)).returning();
    return updated;
  }

  async getZipCodesByState(state: string): Promise<ZipCode[]> {
    return db.select().from(zipCodes).where(eq(zipCodes.state, state.toUpperCase())).orderBy(zipCodes.zip);
  }

  async getZipCodeStates(): Promise<{ state: string; count: number }[]> {
    const result = await db.select({
      state: zipCodes.state,
      count: sql<number>`count(distinct ${zipCodes.zip})::int`,
    }).from(zipCodes).groupBy(zipCodes.state).orderBy(zipCodes.state);
    return result;
  }

  async getZipCodesCount(): Promise<number> {
    const [result] = await db.select({ count: sql<number>`count(*)::int` }).from(zipCodes);
    return result.count;
  }

  async createZipCode(zipCode: InsertZipCode): Promise<ZipCode> {
    const [created] = await db.insert(zipCodes).values(zipCode).returning();
    return created;
  }

  async createZipCodes(zipCodeList: InsertZipCode[]): Promise<void> {
    if (zipCodeList.length === 0) return;
    const batchSize = 500;
    for (let i = 0; i < zipCodeList.length; i += batchSize) {
      const batch = zipCodeList.slice(i, i + batchSize);
      await db.insert(zipCodes).values(batch).onConflictDoNothing();
    }
  }

  async replaceAllZipCodes(zipCodeList: InsertZipCode[]): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.delete(zipCodes);
      if (zipCodeList.length === 0) return;
      const batchSize = 500;
      for (let i = 0; i < zipCodeList.length; i += batchSize) {
        const batch = zipCodeList.slice(i, i + batchSize);
        await tx.insert(zipCodes).values(batch).onConflictDoNothing();
      }
    });
  }

  async deleteZipCode(id: string): Promise<void> {
    await db.delete(zipCodes).where(eq(zipCodes.id, id));
  }

  async createEnrichmentJob(job: Partial<EnrichmentJob>): Promise<EnrichmentJob> {
    const [created] = await db.insert(enrichmentJobs).values(job as any).returning();
    return created;
  }

  async getEnrichmentJob(id: string): Promise<EnrichmentJob | undefined> {
    const [job] = await db.select().from(enrichmentJobs).where(eq(enrichmentJobs.id, id));
    return job;
  }

  async getEnrichmentJobs(userId?: string): Promise<EnrichmentJob[]> {
    if (userId) {
      return db.select({
        id: enrichmentJobs.id,
        userId: enrichmentJobs.userId,
        state: enrichmentJobs.state,
        status: enrichmentJobs.status,
        fileName: enrichmentJobs.fileName,
        totalRows: enrichmentJobs.totalRows,
        processedRows: enrichmentJobs.processedRows,
        options: enrichmentJobs.options,
        results: enrichmentJobs.results,
        rows: sql<any>`'[]'::jsonb`,
        createdAt: enrichmentJobs.createdAt,
        completedAt: enrichmentJobs.completedAt,
      }).from(enrichmentJobs).where(eq(enrichmentJobs.userId, userId)).orderBy(desc(enrichmentJobs.createdAt));
    }
    return db.select({
      id: enrichmentJobs.id,
      userId: enrichmentJobs.userId,
      state: enrichmentJobs.state,
      status: enrichmentJobs.status,
      fileName: enrichmentJobs.fileName,
      totalRows: enrichmentJobs.totalRows,
      processedRows: enrichmentJobs.processedRows,
      options: enrichmentJobs.options,
      results: enrichmentJobs.results,
      rows: sql<any>`'[]'::jsonb`,
      createdAt: enrichmentJobs.createdAt,
      completedAt: enrichmentJobs.completedAt,
    }).from(enrichmentJobs).orderBy(desc(enrichmentJobs.createdAt));
  }

  async updateEnrichmentJob(id: string, data: Partial<EnrichmentJob>): Promise<EnrichmentJob | undefined> {
    const [updated] = await db.update(enrichmentJobs).set(data as any).where(eq(enrichmentJobs.id, id)).returning();
    return updated;
  }

  async deleteEnrichmentJob(id: string): Promise<void> {
    await db.delete(enrichmentJobs).where(eq(enrichmentJobs.id, id));
  }

  async findGlobalDuplicates(items: { businessName: string; address: string; phone: string; placeId?: string }[]): Promise<Set<number>> {
    if (items.length === 0) return new Set();
    const duplicateIndices = new Set<number>();

    const placeIds = items.map(i => i.placeId).filter(Boolean) as string[];
    let existingPlaceIds = new Set<string>();
    if (placeIds.length > 0) {
      const rows = await db.select({ placeId: businesses.placeId })
        .from(businesses)
        .where(and(
          sql`${businesses.placeId} IS NOT NULL`,
          sql`${businesses.placeId} != ''`,
          inArray(businesses.placeId, placeIds)
        ));
      existingPlaceIds = new Set(rows.map(r => r.placeId!));
    }

    for (let i = 0; i < items.length; i++) {
      if (items[i].placeId && existingPlaceIds.has(items[i].placeId!)) {
        duplicateIndices.add(i);
      }
    }

    const normalize = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const normalizePhone = (s: string) => (s || "").replace(/\D/g, "");
    const makeKey = (name: string, phone: string, addr: string) => {
      return `${normalize(name)}|${normalizePhone(phone)}|${normalize(addr).slice(0, 20)}`;
    };

    const allBiz = await db.select({
      businessName: businesses.businessName,
      phone: businesses.phone,
      address: businesses.address,
    }).from(businesses).where(eq(businesses.isDuplicate, false));

    const existingKeys = new Set<string>();
    for (const b of allBiz) {
      existingKeys.add(makeKey(b.businessName, b.phone || "", b.address || ""));
    }

    for (let i = 0; i < items.length; i++) {
      if (duplicateIndices.has(i)) continue;
      const key = makeKey(items[i].businessName, items[i].phone, items[i].address);
      if (existingKeys.has(key)) {
        duplicateIndices.add(i);
      }
    }

    return duplicateIndices;
  }

  async deleteBusinessesByJob(jobId: string): Promise<number> {
    const deleted = await db.delete(businesses).where(eq(businesses.jobId, jobId)).returning({ id: businesses.id });
    return deleted.length;
  }
}

export const storage = new DatabaseStorage();
