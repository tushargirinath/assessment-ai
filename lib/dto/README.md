# Data Transfer Objects (DTO) Rule

## Rule
**All API routes and server responses MUST return explicit, typed Data Transfer Objects (DTOs). Never return raw Prisma database rows.**

### Why?
1. **Security**: Correct answers (`question_options.is_correct`), explanations, hidden coding test cases (`coding_test_cases` where `visibility = 'HIDDEN'`), and internal model weights must NEVER reach the client browser before or during an active assessment attempt.
2. **Contract stability**: Database schema changes will not break client interfaces unexpectedly.
3. **Flow safety**: Assessment questions delivered during preview and taking phases must only contain safe, displayable fields per flow specifications.

### Guidelines
- Define DTO interfaces/types in `lib/dto/`.
- Use transform functions (e.g., `toQuestionDTO(row)`) that explicitly pick and format client-safe fields.
- Validate all incoming payloads with Zod schemas matching the DTO definitions.
