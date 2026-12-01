# Assessment AI - Python AI Service

FastAPI microservice for AI generation, JD analysis, skill extraction, and secure coding challenge sandbox execution.

## Deployment & Docker Hosting Requirements (Phase 6 Note)

> [!IMPORTANT]
> **Docker Execution Host Requirement**:
> The code runner executes untrusted user code inside isolated Docker containers (`python:3.12-slim` and `node:22-slim`).
> This execution environment requires a host with access to a running Docker daemon (e.g., Linux VM, AWS EC2, GCP Compute Engine, or a dedicated container execution service).
> Typical serverless hosting platforms (such as Vercel, Netlify, or standard AWS Lambda) cannot launch nested Docker containers and cannot host the execution runner directly. Phase 6 deployment will require a VM or dedicated container host.

## Requirements
- Python 3.11+
- pip

## Setup & Running

1. **Activate virtual environment**:
   ```bash
   # Windows PowerShell
   .\venv\Scripts\Activate.ps1

   # macOS / Linux
   source venv/bin/activate
   ```

2. **Install dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

3. **Configure environment variables**:
   Ensure `.env` contains:
   ```env
   XAI_API_KEY="your-xai-api-key"
   XAI_MODEL="grok-2-latest"
   XAI_BASE_URL="https://api.x.ai/v1"
   AI_SERVICE_SECRET="dev-ai-secret-assessment-ai-2026"
   PORT=8000
   ```

4. **Run development server**:
   ```bash
   uvicorn main:app --reload --port 8000
   ```

5. **Verify**:
   - Health check: `GET http://localhost:8000/health`
   - Authenticated endpoints require header `X-AI-Secret: dev-ai-secret-assessment-ai-2026`
