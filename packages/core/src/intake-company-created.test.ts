import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { activities, companies, workflowRuns, workflows } from "@copyr/db/schema.js";
import type { RealtimeEvent } from "@copyr/contracts";
import { ingestEmail } from "./services/emails.js";
import { createIntakeForm, submitIntakeForm } from "./services/workspace.js";
import { evaluateWorkflowsForEvent } from "./services/automation.js";
import { cleanupWorkspace, getTestDb, seedWorkspace, type WsFixture } from "./test-db.js";

const db = await getTestDb();

describe.skipIf(db === null)("intake paths emit company.created (integration)", () => {
  let fx: WsFixture;

  beforeAll(async () => {
    fx = await seedWorkspace(db!);
  });

  afterAll(async () => {
    await cleanupWorkspace(fx);
  });

  const activityTypesFor = async (entityId: string) => {
    const rows = await db!
      .select({ type: activities.type })
      .from(activities)
      .where(and(eq(activities.workspaceId, fx.workspaceId), eq(activities.entityId, entityId)));
    return rows.map((r) => r.type);
  };

  it("logs company.created next to deal.created for a company created from email", async () => {
    const suffix = randomUUID().slice(0, 6);
    await ingestEmail(fx.ctx, fx.workspaceId, {
      messageId: `<intake-${suffix}@test>`,
      from: { email: `founder@novatide${suffix}.io`, name: "Founder" },
      to: ["deals@test.copyr.dev"],
      subject: "Raising our seed round",
      text: "Hi, we're raising a seed round and would love to share the deck.",
      attachments: [],
    });

    const [created] = await db!
      .select({ entityId: activities.entityId })
      .from(activities)
      .where(and(eq(activities.workspaceId, fx.workspaceId), eq(activities.type, "company.created")));
    expect(created).toBeDefined();
    expect(await activityTypesFor(created!.entityId)).toEqual(
      expect.arrayContaining(["company.created", "deal.created"]),
    );
  });

  it("runs a company.created workflow for the email-created company", async () => {
    const [wf] = await db!
      .insert(workflows)
      .values({
        workspaceId: fx.workspaceId,
        name: "Note new companies",
        triggerEvent: "company.created",
        conditions: [{ field: "company.domain", op: "exists" }],
        actions: [{ type: "add_note", config: { body: "New company: {{company.name}}" } }],
        isEnabled: true,
      })
      .returning();

    const [row] = await db!
      .select()
      .from(activities)
      .where(and(eq(activities.workspaceId, fx.workspaceId), eq(activities.type, "company.created")));
    const event: RealtimeEvent = {
      id: row!.id,
      workspaceId: row!.workspaceId,
      entityType: row!.entityType,
      entityId: row!.entityId,
      companyId: row!.companyId,
      dealId: row!.dealId,
      type: row!.type,
      actor: row!.actor,
      summary: row!.summary,
      data: row!.data,
      createdAt: row!.createdAt.toISOString(),
    } as RealtimeEvent;

    await evaluateWorkflowsForEvent(fx.ctx, event);

    const runs = await db!
      .select({ id: workflowRuns.id })
      .from(workflowRuns)
      .where(and(eq(workflowRuns.workflowId, wf!.id), eq(workflowRuns.entityId, row!.entityId)));
    expect(runs.length).toBeGreaterThan(0);
  });

  it("does not log company.created when the email matches an existing company", async () => {
    const [existing] = await db!
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, fx.companyId));
    const before = await activityTypesFor(fx.companyId);
    const suffix = randomUUID().slice(0, 6);
    await ingestEmail(fx.ctx, fx.workspaceId, {
      messageId: `<match-${suffix}@test>`,
      from: { email: "partner@gmail.com", name: "Partner" },
      to: ["deals@test.copyr.dev"],
      subject: `Update on ${existing!.name}`,
      text: "Quick note on the existing deal.",
      attachments: [],
    });
    const after = await activityTypesFor(fx.companyId);
    expect(after.filter((t) => t === "company.created").length).toBe(
      before.filter((t) => t === "company.created").length,
    );
  });

  it("logs company.created for a company created via the intake form", async () => {
    const form = await createIntakeForm(
      fx.ctx,
      { workspaceId: fx.workspaceId, actor: { userId: fx.userIds.owner, source: "api" } },
      { name: "Pitch us" },
    );
    const { companyId } = await submitIntakeForm(fx.ctx, form.slug, {
      company_name: `Form Co ${randomUUID().slice(0, 6)}`,
      website: "https://formco.example",
    });
    expect(await activityTypesFor(companyId)).toEqual(
      expect.arrayContaining(["company.created", "deal.created"]),
    );
  });
});
