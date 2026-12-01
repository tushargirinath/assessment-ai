-- 003_indexes.sql: Hot query performance indexes (Idempotent)
-- Phase 5 Fix & Polish pass

-- 1. Assessment user lookups and status filtering
CREATE INDEX IF NOT EXISTS idx_assessments_user_created_hot 
  ON assessments(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_assessments_user_status_hot 
  ON assessments(user_id, status);

-- 2. Question selection engine indexes (library lookups by skill and difficulty)
CREATE INDEX IF NOT EXISTS idx_question_skills_skill_q_hot 
  ON question_skills(skill_id, question_id);

CREATE INDEX IF NOT EXISTS idx_questions_area_diff_active_hot 
  ON questions(area_of_interest_id, difficulty, active);

CREATE INDEX IF NOT EXISTS idx_questions_job_diff_active_hot 
  ON questions(job_title_id, difficulty, active);

-- 3. Coding challenge selection engine indexes
CREATE INDEX IF NOT EXISTS idx_coding_question_skills_skill_q_hot 
  ON coding_question_skills(skill_id, coding_question_id);

CREATE INDEX IF NOT EXISTS idx_coding_questions_diff_lang_active_hot 
  ON coding_questions(difficulty, language, active);

CREATE INDEX IF NOT EXISTS idx_coding_test_cases_q_vis_order_hot 
  ON coding_test_cases(coding_question_id, visibility, display_order);

-- 4. Assessment taking and preview lookups
CREATE INDEX IF NOT EXISTS idx_assessment_questions_asmt_seq_hot 
  ON assessment_questions(assessment_id, sequence);

CREATE INDEX IF NOT EXISTS idx_assessment_skills_asmt_hot 
  ON assessment_skills(assessment_id);

CREATE INDEX IF NOT EXISTS idx_user_answers_aq_user_hot 
  ON user_answers(assessment_question_id, user_id);

-- 5. 30-day anti-repetition rule query
CREATE INDEX IF NOT EXISTS idx_user_question_history_user_qid_correct_hot 
  ON user_question_history(user_id, question_id, last_correct_at);
