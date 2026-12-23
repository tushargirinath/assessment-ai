import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { getStagingCreds, signIn } from "./helpers";

test.describe("Staging Accessibility & Authenticated CSP Audit", () => {
  test("scans 12 key public, candidate, and admin pages with axe-core (0 serious/critical) and collects CSP violations", async ({
    browser,
  }) => {
    const { candidate, adminFull } = getStagingCreds();
    const cspViolations: Array<{ page: string; directive: string; blockedUri: string }> = [];

    async function checkPage(
      p: import("@playwright/test").Page,
      url: string
    ) {
      await p.goto(url, { waitUntil: "networkidle" });
      await p.waitForTimeout(300);

      const results = await new AxeBuilder({ page: p }).analyze();
      const seriousOrCritical = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical"
      );
      expect(
        seriousOrCritical,
        `Accessibility violations on ${url}: ${JSON.stringify(
          seriousOrCritical.map((v) => ({ id: v.id, impact: v.impact, help: v.help }))
        )}`
      ).toEqual([]);
    }

    function attachCspListener(p: import("@playwright/test").Page) {
      p.on("request", (req) => {
        if (req.url().includes("/api/csp-report")) {
          try {
            const body = JSON.parse(req.postData() || "{}");
            const rep = body["csp-report"] || body[0]?.body || body;
            cspViolations.push({
              page: new URL(p.url()).pathname,
              directive: rep["violated-directive"] || rep.effectiveDirective || "unknown",
              blockedUri: String(rep["blocked-uri"] || rep.blockedURL || "").split(/[?#]/)[0],
            });
          } catch {}
        }
      });
    }

    // 1. Public pages
    const pubCtx = await browser.newContext();
    const pubPage = await pubCtx.newPage();
    attachCspListener(pubPage);
    for (const u of ["/", "/login", "/signup"]) {
      await checkPage(pubPage, u);
    }
    await pubCtx.close();

    // 2. Candidate pages (assessments list, new, MCQ take, coding take, result)
    const candCtx = await browser.newContext();
    const candPage = await candCtx.newPage();
    attachCspListener(candPage);
    await signIn(candPage, candidate.email, candidate.password, "/assessments");
    await checkPage(candPage, "/assessments");
    await checkPage(candPage, "/assessments/new");

    // Create a quick 5-question library Aptitude MCQ assessment for take + result a11y
    const catJson = await (await candPage.request.get("/api/catalog/categories")).json();
    const genCat = catJson.categories.find((c: { slug: string }) => c.slug === "general-aptitude");
    const aptArea = genCat.areas.find((a: { slug: string }) => a.slug === "aptitude");
    const mcqAsmt = await (
      await candPage.request.post("/api/assessments", {
        data: {
          categoryId: genCat.id,
          areaOfInterestId: aptArea.id,
          difficulty: "MEDIUM",
          requestedCount: 5,
          previewEnabled: false,
          mode: "MCQ",
          skillIds: [],
        },
      })
    ).json();
    const mcqId = mcqAsmt.assessment.id;
    await candPage.request.post(`/api/assessments/${mcqId}/generate`);
    await candPage.request.post(`/api/assessments/${mcqId}/start`);
    await checkPage(candPage, `/assessments/${mcqId}/take`);
    await candPage.request.post(`/api/assessments/${mcqId}/submit`);
    await checkPage(candPage, `/assessments/${mcqId}/result`);
    await candPage.request.delete(`/api/assessments/${mcqId}`);

    // Create a Coding assessment (Software Engineer) to scan Monaco coding take page
    const techCat = catJson.categories.find((c: { slug: string }) => c.slug === "technology");
    const devArea = techCat.areas[0];
    const areaDetail = await (
      await candPage.request.get(`/api/catalog/areas/${devArea.slug}`)
    ).json();
    const codingJob = areaDetail.area.jobTitles.find(
      (j: { assessmentFlow: string }) => j.assessmentFlow === "CODING"
    );
    if (codingJob) {
      const codeAsmt = await (
        await candPage.request.post("/api/assessments", {
          data: {
            categoryId: techCat.id,
            areaOfInterestId: devArea.id,
            jobTitleId: codingJob.id,
            difficulty: "MEDIUM",
            experienceLevel: "MID",
            requestedCount: 1,
            previewEnabled: false,
            mode: "CODING",
            skillIds: [],
          },
        })
      ).json();
      if (codeAsmt.assessment?.id) {
        const cid = codeAsmt.assessment.id;
        await candPage.request.post(`/api/assessments/${cid}/jd`, {
          data: { generate: true },
        });
        await candPage.request.post(`/api/assessments/${cid}/generate`);
        await candPage.request.post(`/api/assessments/${cid}/start`);
        await checkPage(candPage, `/assessments/${cid}/take`);
        await candPage.request.delete(`/api/assessments/${cid}`);
      }
    }
    await candCtx.close();

    // 3. Admin pages
    const admCtx = await browser.newContext();
    const admPage = await admCtx.newPage();
    attachCspListener(admPage);
    await signIn(admPage, adminFull.email, adminFull.password, "/admin");
    for (const u of ["/admin", "/admin/questions", "/admin/coverage", "/admin/audit"]) {
      await checkPage(admPage, u);
    }
    await admCtx.close();

    console.log("Authenticated CSP violations observed:", cspViolations.length);
    for (const v of cspViolations) {
      console.log("CSP VIOLATION:", v);
    }
  });
});
