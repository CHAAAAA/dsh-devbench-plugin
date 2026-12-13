/** Default requirement Markdown scaffold. */
const parts = ["# ","\n\n## 背景\n\n\n## 需求内容\n\n\n## 验收标准\n\n"]
export function defaultRequirementBody(title) {
  return parts[0] + title + parts[1]
}

/** Default Git commit message. */
export const DEFAULT_COMMIT_MESSAGE = "chore(requirements): 更新需求文档"

/**
 * Appended to a requirement execution prompt when the requirement asks for an
 * isolated worktree. The plugin no longer creates worktrees itself: the native
 * DSH worktree service owns the directory, branch, cleanup, and restoration.
 */
export const WORKTREE_EXECUTION_INSTRUCTION = [
  '## 隔离工作树（强制执行）',
  '本次需求必须在独立 Git 工作树中完成：',
  '1. 第一步调用 enter_worktree 工具创建并进入工作树，不要传入 name，由 DSH 生成分支名；',
  '2. 若工具不可用或创建失败，立即停止并说明原因，不要退回主工作区修改代码；',
  '3. 之后所有读写与命令都在工作树内进行；需求文档使用绝对路径，可直接读取。',
].join('\n')
