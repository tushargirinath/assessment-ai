import type { Prisma } from "@prisma/client";

/**
 * Candidate Visibility Rules (Single Source of Truth)
 * --------------------------------------------------
 * 1. A candidate may ONLY see catalog items, skills, library JDs, and library
 *    questions that have `publish_status = 'LIVE'` AND `active = true`.
 * 2. Parent chains must also be visible:
 *    - Area: visible AND its Category is visible.
 *    - JobTitle: visible AND its Area is visible AND its Category is visible.
 *    - Library JD: visible, `created_by_user_id IS NULL`, AND its JobTitle chain is visible.
 *    - MCQ / Coding Question: visible AND has at least one LIVE, active skill.
 * 3. Private candidate JDs (`created_by_user_id = userId`) belong only to their
 *    creator and are EXEMPT from the `publish_status = 'LIVE'` filter (though new
 *    candidate JDs are still inserted with `publish_status = 'LIVE'` explicitly).
 * 4. Existing-assessment queries (`assessment_questions` snapshots, `assessment_skills`,
 *    saved `jdText`, `userAnswers`, results, reports, and PDFs) MUST NOT apply
 *    these visibility filters so historical and in-progress assessments never break
 *    when source content is later unpublished or archived.
 */

export const isVisible = {
  publish_status: "LIVE",
  active: true,
} as const;

export const liveCategory: Prisma.CategoryWhereInput = {
  ...isVisible,
};

export const liveArea: Prisma.AreaOfInterestWhereInput = {
  ...isVisible,
  category: {
    is: liveCategory,
  },
};

export const liveJobTitle: Prisma.JobTitleWhereInput = {
  ...isVisible,
  areaOfInterest: {
    is: liveArea,
  },
};

export const liveSkill: Prisma.SkillWhereInput = {
  ...isVisible,
};

export const liveMcqQuestion: Prisma.QuestionWhereInput = {
  ...isVisible,
  questionSkills: {
    some: {
      skill: {
        is: liveSkill,
      },
    },
  },
};

export const liveCodingQuestion: Prisma.CodingQuestionWhereInput = {
  ...isVisible,
  codingQuestionSkills: {
    some: {
      skill: {
        is: liveSkill,
      },
    },
  },
};

export const liveLibraryJd: Prisma.JobDescriptionWhereInput = {
  ...isVisible,
  createdByUserId: null,
  jobTitle: {
    is: liveJobTitle,
  },
};

/**
 * Candidate catalog-listing variants (Admin Prompt 4):
 * - Keep liveCategory, liveArea, and liveJobTitle unchanged so assessment
 *   validation (setup, JD, skills, generate) does not reject an in-flight
 *   CONFIGURING assessment whose area temporarily became "empty".
 * - In the public catalog browse endpoints (getLiveCategories / getLiveAreaBySlug):
 *   - A ROLE_BASED area is only listed if it has at least one LIVE job title.
 *   - A GENERAL area is only listed if it has at least one eligible LIVE MCQ
 *     question in question_areas with at least one LIVE skill.
 *   - A category is only listed if it has at least one listable LIVE area.
 */
export const liveCatalogArea: Prisma.AreaOfInterestWhereInput = {
  ...liveArea,
  OR: [
    {
      assessmentClassification: "ROLE_BASED",
      jobTitles: {
        some: liveJobTitle,
      },
    },
    {
      assessmentClassification: "GENERAL",
      question_areas: {
        some: {
          questions: {
            is: liveMcqQuestion,
          },
        },
      },
    },
  ],
};

export const liveCatalogCategory: Prisma.CategoryWhereInput = {
  ...liveCategory,
  areasOfInterest: {
    some: liveCatalogArea,
  },
};

export function candidateJdWhere(userId: string): Prisma.JobDescriptionWhereInput {
  return {
    OR: [
      liveLibraryJd,
      {
        createdByUserId: userId,
        active: true,
      },
    ],
  };
}
