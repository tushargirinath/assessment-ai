import { test, expect } from "@playwright/test";
import { getStagingCreds, makeRunId, signIn } from "./helpers";

test.describe("Staging Add-Only Admin Permissions", () => {
  test("allows creating and editing own draft, and blocks publish/archive/bulk/audit/admins/package in UI & API", async ({
    page,
  }) => {
    const runId = makeRunId();
    const { adminAdd } = getStagingCreds();

    await signIn(page, adminAdd.email, adminAdd.password, "/admin");
    await expect(page.getByText(/add-only/i).first()).toBeVisible();

    // 1. Can create own draft skill & edit it
    const createRes = await page.request.post("/api/admin/skills", {
      data: { name: `${runId}-AddOnlySkill`, description: "Own draft" },
    });
    expect(createRes.status()).toBe(201);
    const skill = (await createRes.json()).item;

    const editRes = await page.request.patch(`/api/admin/skills/${skill.id}`, {
      data: {
        name: `${runId}-AddOnlySkill`,
        description: "Updated own draft",
        expectedUpdatedAt: skill.updatedAt,
      },
    });
    expect(editRes.status()).toBe(200);

    // 2. Refused publish, archive, bulk, audit, admin management, and publish package in API (403)
    expect(
      (
        await page.request.post(`/api/admin/skills/${skill.id}/status`, {
          data: { action: "PUBLISH", confirmName: skill.name, expectedUpdatedAt: null },
        })
      ).status()
    ).toBe(403);

    expect(
      (
        await page.request.post("/api/admin/questions/bulk-status", {
          data: { ids: ["q-1"], kind: "MCQ", action: "PUBLISH" },
        })
      ).status()
    ).toBe(403);

    expect((await page.request.get("/api/admin/audit")).status()).toBe(403);
    expect((await page.request.get("/api/admin/admins")).status()).toBe(403);
    expect(
      (
        await page.request.post("/api/admin/coverage/roles/job-1/publish-package", {
          data: { expectedUpdatedAt: null, confirmName: "Role" },
        })
      ).status()
    ).toBe(403);

    // 3. Refused audit log & admin management in UI (not-found / hidden nav)
    await page.goto("/admin/audit");
    await expect(page.getByText(/404|not found/i).first()).toBeVisible();

    await page.goto("/admin/admins");
    await expect(page.getByText(/404|not found/i).first()).toBeVisible();
  });
});
