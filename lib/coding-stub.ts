/**
 * Generates a language-correct function stub when starter_code is empty.
 * Uses function_name and the argument count of the first public test case.
 */
export function generateStarterStub(
  functionName: string,
  language: string,
  firstPublicTest?: { input: any[] } | null
): string {
  const argCount = Array.isArray(firstPublicTest?.input) ? firstPublicTest.input.length : 1;
  const isPython = language.toLowerCase() === "python";

  // Generate clean argument names: a, b, c, ... or arg1, arg2, ...
  const argNames: string[] = [];
  const letters = ["a", "b", "c", "d", "e", "f"];
  for (let i = 0; i < argCount; i++) {
    argNames.push(i < letters.length ? letters[i] : `arg${i + 1}`);
  }
  const argsStr = argNames.join(", ");

  const cleanFnName = (functionName || "solution").trim();

  if (isPython) {
    return `def ${cleanFnName}(${argsStr}):\n    pass\n`;
  } else {
    return `function ${cleanFnName}(${argsStr}) {\n  \n}\n`;
  }
}

/**
 * Resolves the initial code for a coding challenge:
 * 1. Saved draft if present
 * 2. Pre-seeded challenge starterCode if non-empty
 * 3. Synthesized stub from functionName and test cases
 */
export function resolveInitialCode(
  challenge: {
    starterCode?: string | null;
    functionName: string;
    language: string;
    publicTestCases?: { input: any[] }[];
  },
  savedCode?: string | null
): string {
  if (savedCode && savedCode.trim().length > 0) {
    return savedCode;
  }
  if (challenge.starterCode && challenge.starterCode.trim().length > 0) {
    return challenge.starterCode;
  }
  return generateStarterStub(
    challenge.functionName,
    challenge.language,
    challenge.publicTestCases?.[0]
  );
}
