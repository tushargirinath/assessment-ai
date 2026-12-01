import { NextRequest, NextResponse } from "next/server";
import PDFDocument from "pdfkit";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getOrGenerateAssessmentReport } from "@/lib/report-service";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        jobTitle: true,
        areaOfInterest: true,
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (assessment.status !== "COMPLETED") {
      return NextResponse.json(
        { error: "Assessment must be completed to download report" },
        { status: 400 }
      );
    }

    const report = await getOrGenerateAssessmentReport(id, user.id);

    // Compute duration
    let durationText = "N/A";
    if (assessment.startedAt && assessment.completedAt) {
      const totalSec = Math.floor(
        (assessment.completedAt.getTime() - assessment.startedAt.getTime()) / 1000
      );
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      durationText = `${mins}m ${secs}s`;
    }

    const percentage = Number(assessment.percentage || 0);
    const perfBand =
      percentage >= 85
        ? "Excellent (85-100%)"
        : percentage >= 70
        ? "Proficient (70-84%)"
        : percentage >= 50
        ? "Developing (50-69%)"
        : "Needs Improvement (<50%)";

    const rawScores = (assessment.skillScores as any) || [];
    const skillScores: Array<{
      skillName: string;
      correct: number;
      total: number;
      percentage: number;
    }> = Array.isArray(rawScores) ? rawScores : Object.values(rawScores);

    // Generate PDF stream
    const doc = new PDFDocument({ margin: 45, size: "A4" });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));

    const pdfPromise = new Promise<Buffer>((resolve, reject) => {
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
    });

    // --- Header ---
    doc
      .fillColor("#1E40AF")
      .fontSize(22)
      .font("Helvetica-Bold")
      .text("Assessment AI", 45, 45);

    doc
      .fillColor("#64748B")
      .fontSize(10)
      .font("Helvetica")
      .text("Candidate Performance & Evaluation Report", 45, 72);

    doc
      .strokeColor("#E2E8F0")
      .lineWidth(1)
      .moveTo(45, 90)
      .lineTo(550, 90)
      .stroke();

    // --- Assessment Details ---
    let y = 105;
    doc.fillColor("#0F172A").fontSize(11).font("Helvetica-Bold").text("Assessment Details", 45, y);
    y += 18;

    doc.fontSize(9).font("Helvetica").fillColor("#475569");
    doc.text(`Candidate: ${user.email}`, 45, y);
    doc.text(`Role / Focus: ${assessment.jobTitle?.name || assessment.areaOfInterest?.name || "General"}`, 300, y);
    y += 14;

    doc.text(`Difficulty: ${assessment.difficulty}`, 45, y);
    doc.text(`Mode: ${assessment.mode === "CODING" ? "Coding Assessment" : "MCQ Assessment"}`, 300, y);
    y += 14;

    doc.text(`Duration: ${durationText}`, 45, y);
    doc.text(`Date Completed: ${assessment.completedAt ? assessment.completedAt.toLocaleDateString() : "N/A"}`, 300, y);
    y += 24;

    // --- Performance Score Box ---
    doc.rect(45, y, 505, 55).fillAndStroke("#F8FAFC", "#CBD5E1");
    doc
      .fillColor("#1E3A8A")
      .fontSize(20)
      .font("Helvetica-Bold")
      .text(`${assessment.score} / ${assessment.total}`, 65, y + 12);

    doc
      .fillColor("#475569")
      .fontSize(10)
      .font("Helvetica")
      .text(`Score: ${percentage.toFixed(1)}%`, 65, y + 36);

    doc
      .fillColor("#0F172A")
      .fontSize(12)
      .font("Helvetica-Bold")
      .text(`Band: ${perfBand}`, 260, y + 20);

    y += 75;

    // --- Executive Summary ---
    doc.fillColor("#0F172A").fontSize(11).font("Helvetica-Bold").text("Executive Summary", 45, y);
    y += 16;

    doc.fontSize(9.5).font("Helvetica").fillColor("#334155").text(report.summary, 45, y, {
      width: 505,
      lineGap: 3,
    });
    y = doc.y + 16;

    // --- Skills Breakdown Table ---
    if (skillScores.length > 0) {
      doc.fillColor("#0F172A").fontSize(11).font("Helvetica-Bold").text("Skill Breakdown", 45, y);
      y += 16;

      // Table Header
      doc.rect(45, y, 505, 20).fillAndStroke("#EFF6FF", "#BFDBFE");
      doc.fillColor("#1E40AF").fontSize(8.5).font("Helvetica-Bold");
      doc.text("Skill", 55, y + 6);
      doc.text("Questions Correct", 320, y + 6);
      doc.text("Proficiency", 460, y + 6);
      y += 20;

      for (const s of skillScores) {
        doc.rect(45, y, 505, 18).fillAndStroke("#FFFFFF", "#E2E8F0");
        doc.fillColor("#334155").fontSize(8.5).font("Helvetica");
        doc.text(s.skillName, 55, y + 5);
        doc.text(`${s.correct} of ${s.total}`, 320, y + 5);
        doc.text(`${Math.round(s.percentage)}%`, 460, y + 5);
        y += 18;
      }
      y += 16;
    }

    // --- Strengths & Improvements ---
    if (y > 650) {
      doc.addPage();
      y = 45;
    }

    if (report.strengths.length > 0) {
      doc.fillColor("#0F172A").fontSize(11).font("Helvetica-Bold").text("Key Strengths", 45, y);
      y += 14;
      for (const st of report.strengths) {
        doc.fillColor("#1D4ED8").fontSize(9).font("Helvetica-Bold").text(`• ${st.skill}: `, 50, y, {
          continued: true,
        });
        doc.fillColor("#334155").font("Helvetica").text(st.insight);
        y = doc.y + 4;
      }
      y += 12;
    }

    if (report.improvements.length > 0) {
      if (y > 670) {
        doc.addPage();
        y = 45;
      }
      doc.fillColor("#0F172A").fontSize(11).font("Helvetica-Bold").text("Areas for Improvement", 45, y);
      y += 14;
      for (const imp of report.improvements) {
        doc.fillColor("#475569").fontSize(9).font("Helvetica-Bold").text(`• ${imp.skill}: `, 50, y, {
          continued: true,
        });
        doc.fillColor("#334155").font("Helvetica").text(imp.insight);
        y = doc.y + 3;

        for (const act of imp.focusActions) {
          doc.fillColor("#64748B").fontSize(8.5).font("Helvetica").text(`   - ${act}`, 60, y);
          y = doc.y + 2;
        }
        y += 4;
      }
      y += 12;
    }

    if (report.nextSteps.length > 0) {
      if (y > 680) {
        doc.addPage();
        y = 45;
      }
      doc.fillColor("#0F172A").fontSize(11).font("Helvetica-Bold").text("Recommended Next Steps", 45, y);
      y += 14;
      for (const step of report.nextSteps) {
        doc.fillColor("#334155").fontSize(9).font("Helvetica").text(`1. ${step}`, 50, y);
        y = doc.y + 4;
      }
    }

    // Finalize PDF
    doc.end();
    const pdfBuffer = await pdfPromise;

    return new NextResponse(pdfBuffer as any, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="assessment-report-${assessment.id}.pdf"`,
      },
    });
  } catch (err: any) {
    console.error("Failed to generate PDF report:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to generate report PDF" },
      { status: 500 }
    );
  }
}
