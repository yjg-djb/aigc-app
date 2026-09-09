-- Apply explicitly after 0003. Creative and presentation workers scan separate workflows.
CREATE INDEX agent_runtime_queued_workflow ON agent_runtime_tasks
    ((snapshot->>'workflow'), (snapshot->>'created_at'), id) WHERE status='queued';
