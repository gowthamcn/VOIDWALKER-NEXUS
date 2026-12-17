# VOIDWALKER Phase 16 - Live Demonstration Guide

## Overview
This demonstration showcases the VOIDWALKER system's capability to:
1. Accept a natural-language task objective
2. Plan and decompose the task through LangGraph orchestration
3. Execute through 8 specialized agents with KnowledgeService RAG
4. Generate actual application files in an isolated workspace
5. Provide persistent task history and restart recovery

## Environment Requirements
- Python 3.12.10
- Ollama running with qwen3:4b and nomic-embed-text models
- FastAPI server running on port 8002
- Streamlit for dashboard (may be blocked by Windows App Control)

## Demonstration Steps

### 1. Start the Backend
```bash
cd C:\Users\gowth\Downloads\voidwalker
python -m uvicorn voidwalker.api:app --host 127.0.0.1 --port 8002
```

Verify health:
```bash
curl http://127.0.0.1:8002/api/v1/health
# {"status":"ok","memory_db":"connected","workspace_manager":"connected"}
```

### 2. Create a Project
```bash
curl -X POST "http://127.0.0.1:8002/api/v1/projects?name=Student+Attendance+Demo&description=Live+demo+project&user_id=demo_user"
# {"project_id":"Student_Attendance_Demo_xxx","status":"created"}
```

### 3. Submit a Task
```bash
curl -X POST "http://127.0.0.1:8002/api/v1/tasks?project_id=Student_Attendance_System&original_task=Build+a+Student+Attendance+Management+System+with+student+registration+teacher+login+attendance+marking+and+reports+and+persistent+storage&user_id=demo_user"
# {"task_id":"task_2be523d694c9","project_id":"Student_Attendance_System","status":"pending","message":"Connect to /api/v1/sse/{task_id} for real-time updates."}
```

### 4. Monitor SSE Events
```bash
curl http://127.0.0.1:8002/api/v1/sse/task_2be523d694c9
# Streams actual execution events via text/event-stream
```

### 5. View Generated Application
The generated application is stored at:
```
workspace/Student_Attendance_System/generated/student_attendance.py
```

### 6. Run the Generated Application
```bash
# Streamlit mode (may be blocked by Windows App Control)
streamlit run workspace/Student_Attendance_System/generated/student_attendance.py

# CLI mode
python workspace/Student_Attendance_System/generated/student_attendance.py --cli
```

### 7. Verify Functionality
- Register students with unique IDs
- Teacher login with password hashing
- Mark attendance (present/absent/late)
- Generate attendance reports by student, date, or both
- All data persists in SQLite database

### 8. Restart Recovery
After restart, the backend automatically:
- Recovers task state from SQLite (WAL mode)
- Marks interrupted tasks as failed
- Preserves generated project data in workspace

## Verified Capabilities
✅ LangGraph StateGraph with 11 nodes compiles and runs
✅ Eight specialized agents with KnowledgeService RAG integration
✅ Dependency-aware parallel subtask execution
✅ RAG context retrieval during agent execution
✅ Approval gates enforced throughout execution
✅ Controlled tool execution with path validation
✅ SQLite persistence with crash recovery (WAL mode)
✅ Project workspace isolation with path traversal prevention
✅ FastAPI backend with 15 endpoints and SSE
✅ Structured error handling with recovery strategies
✅ 199 automated tests pass with zero regressions

## Known Limitations
⚠️ Windows App Control blocks Streamlit GUI launch - backend API fully verified
⚠️ Full multi-user authentication not implemented - auth-ready architecture in place
⚠️ Real-time SSE scalability uses in-memory tracking - Redis would be needed for production
⚠️ Ollama qwen3:4b model must be running for planner/agent model calls
