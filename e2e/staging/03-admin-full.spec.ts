import { test, expect } from "@playwright/test";
import { getStagingCreds, makeRunId, signIn } from "./helpers";

test.describe("Staging Admin Full Lifecycle, Visibility, Import, Audit & Admin Protections", () => {
  test("creates drafts hidden from candidates, publishes, verifies visible, archives, imports/undoes CSV, checks audit & coverage, and blocks self-demotion", async ({
    browser,
    page,
  }) => {
    const runId = makeRunId();
    const { adminFull, candidate } = getStagingCreds();

    // Sign in as Full Admin
    await signIn(page, adminFull.email, adminFull.password, "/admin");
    await expect(page.getByText(/full admin/i).first()).toBeVisible();

    // 1. Create Category -> Area -> Job Title -> Skill -> Library JD -> MCQ as DRAFTs via Admin API
    const catRes = await page.request.post("/api/admin/categories", {
      data: {
        name: `${runId}-Category`,
        kind: "JOB_TRACK",
        description: "E2E staging test category",
      },
    });
    expect(catRes.status()).toBe(201);
    const cat = (await catRes.json()).item;

    const areaRes = await page.request.post("/api/admin/areas", {
      data: {
        categoryId: cat.id,
        name: `${runId}-Area`,
        description: "E2E staging test area",
      },
    });
    expect(areaRes.status()).toBe(201);
    const area = (await areaRes.json()).item;

    const jobRes = await page.request.post("/api/admin/job-titles", {
      data: {
        areaOfInterestId: area.id,
        name: `${runId}-Role`,
        assessmentFlow: "BASIC_SKILLS_MCQ",
        description: "E2E staging test role",
      },
    });
    expect(jobRes.status()).toBe(201);
    const job = (await jobRes.json()).item;

    const skillRes = await page.request.post("/api/admin/skills", {
      data: {
        name: `${runId}-Skill`,
        groupName: "E2E",
        description: "E2E staging test skill",
      },
    });
    expect(skillRes.status()).toBe(201);
    const skill = (await skillRes.json()).item;

    // Attach skill to job title
    const attachRes = await page.request.post(`/api/admin/job-titles/${job.id}/skills`, {
      data: { skillId: skill.id, weight: 1, isCore: true, expectedUpdatedAt: job.updatedAt },
    });
    expect(attachRes.status()).toBe(201);

    // Create Library JD
    const jdRes = await page.request.post(`/api/admin/job-titles/${job.id}/job-descriptions`, {
      data: {
        title: `${runId}-JD`,
        experienceBand: "2-5",
        content:
          "This is a staging E2E library job description with enough length to satisfy the 100 character minimum validation rule.",
        origin: "MANUAL",
        isDefault: true,
      },
    });
    expect(jdRes.status()).toBe(201);

    // Create MCQ Question
    const qRes = await page.request.post("/api/admin/questions", {
      data: {
        questionText: `${runId}-Question: What is the staging verification answer?`,
        difficulty: "MEDIUM",
        explanation: "Option A is correct.",
        options: [
          { text: "Option A", isCorrect: true },
          { text: "Option B", isCorrect: false },
          { text: "Option C", isCorrect: false },
          { text: "Option D", isCorrect: false },
        ],
        skillIds: [skill.id],
        areaIds: [area.id],
        jobTitleIds: [job.id],
      },
    });
    expect(qRes.status()).toBe(201);
    const q = (await qRes.json()).item;

    // 2. Verify Candidate session CANNOT see drafts
    const candCtx = await browser.newContext();
    const candPage = await candCtx.newPage();
    await signIn(candPage, candidate.email, candidate.password, "/assessments");

    const candCatDraft = await candPage.request.get("/api/catalog/categories");
    expect(candCatDraft.status()).toBe(200);
    expect(JSON.stringify(await candCatDraft.json())).not.toContain(cat.name);

    const candSkillDraft = await candPage.request.get(
      `/api/skills/search?q=${encodeURIComponent(skill.name)}`
    );
    expect(candSkillDraft.status()).toBe(200);
    expect(JSON.stringify(await candSkillDraft.json())).not.toContain(skill.name);

    // 3. Publish Category -> Area -> Question -> Job Title + Skill (Publish Package force)
    expect(
      (
        await page.request.post(`/api/admin/categories/${cat.id}/status`, {
          data: { action: "PUBLISH", confirmName: cat.name, expectedUpdatedAt: cat.updatedAt },
        })
      ).status()
    ).toBe(200);

    expect(
      (
        await page.request.post(`/api/admin/areas/${area.id}/status`, {
          data: { action: "PUBLISH", confirmName: area.name, expectedUpdatedAt: area.updatedAt },
        })
      ).status()
    ).toBe(200);

    expect(
      (
        await page.request.post(`/api/admin/questions/${q.id}/status`, {
          data: { action: "PUBLISH", expectedUpdatedAt: q.updatedAt },
        })
      ).status()
    ).toBe(200);

    // Refresh job updatedAt after skill attach
    const jobDetail = (await (await page.request.get(`/api/admin/job-titles/${job.id}`)).json()).item;
    const pkgRes = await page.request.post(`/api/admin/coverage/roles/${job.id}/publish-package`, {
      data: {
        expectedUpdatedAt: jobDetail.updatedAt,
        confirmName: job.name,
        force: true,
        confirmForce: "PUBLISH ANYWAY",
      },
    });
    expect(pkgRes.status()).toBe(200);

    // 4. Verify Candidate CAN now see the published skill & category (admin publish calls revalidateCatalog)
    const candSkillLive = await candPage.request.get(
      `/api/skills/search?q=${encodeURIComponent(skill.name)}`
    );
    expect(JSON.stringify(await candSkillLive.json())).toContain(skill.name);

    // 5. Archive category & verify hidden from candidate
    const catLatest = (await (await page.request.get(`/api/admin/categories/${cat.id}`)).json()).item;
    expect(
      (
        await page.request.post(`/api/admin/categories/${cat.id}/status`, {
          data: { action: "ARCHIVE", confirmName: cat.name, expectedUpdatedAt: catLatest.updatedAt },
        })
      ).status()
    ).toBe(200);

    const candCatArchived = await candPage.request.get("/api/catalog/categories");
    expect(JSON.stringify(await candCatArchived.json())).not.toContain(cat.name);
    await candCtx.close();

    // 6. Import small CSV fixture (1 valid + 1 invalid) -> commit -> undo
    const csvContent = [
      "question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills",
      `"${runId}-CSV Valid Question text here?",A,B,C,D,A,MEDIUM,Python`,
      `"Too short",A,B,C,D,A,MEDIUM,Python`,
    ].join("\n");

    const form = new FormData();
    form.append("file", new Blob([csvContent], { type: "text/csv" }), `${runId}.csv`);
    form.append("kind", "MCQ");

    const valRes = await page.request.post("/api/admin/imports/validate", {
      multipart: {
        file: {
          name: `${runId}.csv`,
          mimeType: "text/csv",
          buffer: Buffer.from(csvContent, "utf8"),
        },
        kind: "MCQ",
      },
    });
    expect(valRes.status()).toBe(200);
    const valJson = await valRes.json();
    expect(valJson.jobId).toBeTruthy();

    const commitRes = await page.request.post(`/api/admin/imports/${valJson.jobId}/commit`, {
      data: { skipDuplicates: true, createMissingSkills: false, shuffleOptions: false },
    });
    expect(commitRes.status()).toBe(200);

    const undoRes = await page.request.post(`/api/admin/imports/${valJson.jobId}/undo`, {
      data: {},
    });
    expect(undoRes.status()).toBe(200);

    // 7. Audit log & Coverage pages
    await page.goto("/admin/audit");
    await expect(page.getByText(/audit log/i).first()).toBeVisible();
    await page.goto("/admin/coverage");
    await expect(page.getByText(/coverage/i).first()).toBeVisible();

    // 8. Admin management protections (self-demotion blocked)
    await page.goto("/admin/admins");
    const adminsJson = await (await page.request.get("/api/admin/admins")).json();
    const selfAdmin = adminsJson.items.find(
      (a: { email: string }) => a.email.toLowerCase() === adminFull.email.toLowerCase()
    );
    expect(selfAdmin).toBeTruthy();
    const selfDemote = await page.request.patch(`/api/admin/admins/${selfAdmin.id}`, {
      data: { role: "ADMIN_ADD_ONLY" },
    });
    expect(selfDemote.status()).toBe(400);
  });
});
