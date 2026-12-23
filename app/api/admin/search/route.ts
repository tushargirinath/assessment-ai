import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { prisma } from "@/lib/db";
import { ADMIN_TERMS } from "@/lib/labels";

export const dynamic = "force-dynamic";

export interface AdminGlobalSearchItem {
  id: string;
  type: "JOB_TITLE" | "SKILL" | "QUESTION";
  typeLabel: string;
  title: string;
  status: string;
  active: boolean;
  href: string;
}

export const GET = adminRoute(async ({ request }) => {
  const rawQ = request.nextUrl.searchParams.get("q") ?? "";
  const q = rawQ.trim().slice(0, 80);
  if (!q) {
    return NextResponse.json({ items: [] });
  }

  const [jobTitles, skills, questions] = await Promise.all([
    prisma.jobTitle.findMany({
      where: { name: { contains: q, mode: "insensitive" } },
      take: 5,
      orderBy: { name: "asc" },
      select: { id: true, name: true, publish_status: true, active: true },
    }),
    prisma.skill.findMany({
      where: { name: { contains: q, mode: "insensitive" } },
      take: 5,
      orderBy: { name: "asc" },
      select: { id: true, name: true, publish_status: true, active: true },
    }),
    prisma.question.findMany({
      where: { questionText: { contains: q, mode: "insensitive" } },
      take: 5,
      orderBy: { createdAt: "desc" },
      select: { id: true, questionText: true, publish_status: true, active: true },
    }),
  ]);

  const items: AdminGlobalSearchItem[] = [
    ...jobTitles.map((j) => ({
      id: j.id,
      type: "JOB_TITLE" as const,
      typeLabel: ADMIN_TERMS.jobTitle,
      title: j.name,
      status: j.publish_status,
      active: j.active,
      href: `/admin/job-titles/${encodeURIComponent(j.id)}`,
    })),
    ...skills.map((s) => ({
      id: s.id,
      type: "SKILL" as const,
      typeLabel: ADMIN_TERMS.skill,
      title: s.name,
      status: s.publish_status,
      active: s.active,
      href: `/admin/skills/${encodeURIComponent(s.id)}`,
    })),
    ...questions.map((qu) => ({
      id: qu.id,
      type: "QUESTION" as const,
      typeLabel: ADMIN_TERMS.question,
      title: qu.questionText.slice(0, 90),
      status: qu.publish_status,
      active: qu.active,
      href: `/admin/questions/${encodeURIComponent(qu.id)}`,
    })),
  ];

  return NextResponse.json({ items });
});
