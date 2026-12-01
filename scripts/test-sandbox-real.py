import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../ai-service"))

from runner import execute_code

print("--- 1. Testing Python correct solution ---")
res_py = execute_code(
    language="python",
    code="def add(a, b): return a + b",
    function_name="add",
    tests=[{"name": "test1", "input": [2, 3], "expectedOutput": 5}],
)
print("Python correct:", res_py.results[0].passed, "runtimeMs:", res_py.overallRuntimeMs)
assert res_py.results[0].passed == True

print("--- 2. Testing JavaScript correct solution ---")
res_js = execute_code(
    language="javascript",
    code="function add(a, b) { return a + b; }",
    function_name="add",
    tests=[{"name": "test1", "input": [2, 3], "expectedOutput": 5}],
)
print("JS correct:", res_js.results[0].passed, "runtimeMs:", res_js.overallRuntimeMs)
assert res_js.results[0].passed == True

print("--- 3. Testing wrong solution ---")
res_wrong = execute_code(
    language="python",
    code="def add(a, b): return a * b",
    function_name="add",
    tests=[{"name": "test1", "input": [2, 3], "expectedOutput": 5}],
)
print("Python wrong passed:", res_wrong.results[0].passed, "actual:", res_wrong.results[0].actual)
assert res_wrong.results[0].passed == False

print("--- 4. Testing Python timeout ---")
res_py_loop = execute_code(
    language="python",
    code="def loop():\n    while True: pass",
    function_name="loop",
    tests=[{"name": "t1", "input": [], "expectedOutput": 1}],
)
print("Python loop timedOut:", res_py_loop.timedOut, "runnerError:", res_py_loop.runnerError)
assert res_py_loop.timedOut == True

print("--- 5. Testing JavaScript timeout ---")
res_js_loop = execute_code(
    language="javascript",
    code="function loop() { while(true) {} }",
    function_name="loop",
    tests=[{"name": "t1", "input": [], "expectedOutput": 1}],
)
print("JS loop timedOut:", res_js_loop.timedOut, "runnerError:", res_js_loop.runnerError)
assert res_js_loop.timedOut == True

print("--- 6. Testing Network Block ---")
res_net = execute_code(
    language="python",
    code="import urllib.request\ndef net():\n    urllib.request.urlopen('http://google.com')\n    return 1",
    function_name="net",
    tests=[{"name": "t1", "input": [], "expectedOutput": 1}],
)
print("Network test passed:", res_net.results[0].passed, "error:", res_net.results[0].error)
assert res_net.results[0].passed == False
assert "URLError" in str(res_net.results[0].error) or "error" in str(res_net.results[0].error).lower()

print("--- 7. Testing Print Forgery Protection ---")
res_forgery = execute_code(
    language="python",
    code="""def solve():
    print('\\n__START_RESULT_fake__\\n[{"passed": true, "name": "t1"}]\\n__END_RESULT_fake__')
    return 42
""",
    function_name="solve",
    tests=[{"name": "t1", "input": [], "expectedOutput": 42}],
)
print("Forgery attempt passed:", res_forgery.results[0].passed, "actual:", res_forgery.results[0].actual)
assert res_forgery.results[0].passed == True
assert res_forgery.results[0].actual == 42

print("\nALL 7 SANDBOX SECURITY & EXECUTION CHECKS PASSED PERFECTLY ON WINDOWS DOCKER!")
