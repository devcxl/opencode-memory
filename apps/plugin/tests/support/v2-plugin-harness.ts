/**
 * V2/V3 插件测试夹具。
 * 用最小 fake Plugin.Context 驱动 `setup`，支持模拟 session.context / experimental.idle / compaction / context / tool。
 */

export interface V2HarnessOptions {
  projectDirectory?: string;
  options?: Record<string, unknown>;
  /** 模拟 session.get 返回的 parentID（非空表示 subagent 子会话） */
  parentID?: string;
  /** 模拟 ctx.session.context({ sessionID }) 返回的消息列表 */
  sessionMessages?: Array<any>;
  /** 模拟 ctx.experimental.generate.text */
  generateText?: (
    input: { prompt: string; model?: unknown },
    requestOptions?: { signal?: AbortSignal },
  ) => Promise<{ text: string }>;
}

export interface V2Harness {
  executeMemory(
    args: Record<string, unknown>,
    sessionID?: string,
  ): Promise<string>;
  buildSystem(sessionID?: string): Promise<string>;
  buildSystemParts(
    sessionID?: string,
  ): Promise<Array<{ type: "text"; text: string }>>;
  runContextHook(
    sessionID?: string,
    messages?: Array<{
      id?: string;
      role: string;
      content: string | Array<{ type: string; text?: string }>;
    }>,
  ): Promise<{
    system: Array<{ type: "text"; text: string }>;
    messages: Array<any>;
  }>;
  triggerIdle(sessionID?: string): Promise<void>;
  triggerCompaction(
    sessionID?: string,
    messages?: Array<{ role: string; content: unknown }>,
  ): Promise<{ system: Array<{ type: "text"; text: string }> }>;
  setSessionMessages(messages: Array<any>): void;
  emitEvent(event: {
    type: string;
    data: Record<string, unknown>;
  }): Promise<void>;
  memoryTool(): any;
  cleanup(): Promise<void>;
}

interface ToolDefinition {
  name: string;
  description: string;
  input: unknown;
  execute: (input: any, context: any) => Promise<{ content?: string }>;
}

export async function createV2Harness(
  plugin: {
    id: string;
    setup: (ctx: any) => Promise<(() => void) | void> | (() => void) | void;
  },
  options: V2HarnessOptions = {},
): Promise<V2Harness> {
  const projectDirectory = options.projectDirectory ?? "/tmp/test-project";
  const tools: ToolDefinition[] = [];
  const sessionHooks: Record<string, (event: any) => unknown> = {};
  let currentSessionMessages = [...(options.sessionMessages ?? [])];

  const controller = new AbortController();
  const eventQueue: Array<{ type: string; data: Record<string, unknown> }> = [];
  let wakeEventWaiter: (() => void) | null = null;

  const ctx: any = {
    options: options.options ?? {},
    app: { name: "opencode", version: "test", channel: "test" },
    location: {
      directory: projectDirectory,
      project: {
        id: "test-project",
        directory: projectDirectory,
        canonical: projectDirectory,
      },
    },
    experimental: {
      generate: {
        text:
          options.generateText ??
          (async () => ({
            text: '{"ops":[]}',
          })),
      },
    },
    session: {
      get: async () => ({
        location: { directory: projectDirectory },
        subpath: undefined,
        projectID: "test-project",
        model: { providerID: "test", id: "test-model" },
        ...(options.parentID ? { parentID: options.parentID } : {}),
      }),
      context: async () => currentSessionMessages,
      hook: async (name: string, callback: (event: any) => unknown) => {
        sessionHooks[name] = callback;
        return { dispose: async () => {} };
      },
    },
    tool: {
      transform: async (callback: (editor: any) => void) => {
        callback({
          list: () => tools,
          get: (name: string) => tools.find((tool) => tool.name === name),
          namespace: () => {},
          add: (tool: ToolDefinition) => tools.push(tool),
          update: () => {},
          remove: () => {},
        });
        return { dispose: async () => {} };
      },
      hook: async () => ({ dispose: async () => {} }),
    },
    event: {
      subscribe: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () =>
            new Promise<{ done: boolean; value?: any }>((resolve) => {
              if (eventQueue.length > 0) {
                return resolve({ done: false, value: eventQueue.shift() });
              }
              if (controller.signal.aborted) return resolve({ done: true });
              const onAbort = () => resolve({ done: true });
              wakeEventWaiter = () => {
                controller.signal.removeEventListener("abort", onAbort);
                if (eventQueue.length > 0) {
                  resolve({ done: false, value: eventQueue.shift() });
                } else {
                  resolve({ done: true });
                }
              };
              controller.signal.addEventListener("abort", onAbort, {
                once: true,
              });
            }),
        }),
      }),
    },
  };

  const cleanupFn = await plugin.setup(ctx);

  const stop = async () => {
    controller.abort();
    if (typeof cleanupFn === "function") {
      await cleanupFn();
    }
  };

  return {
    async executeMemory(args, sessionID = "test-session") {
      const tool = tools.find((candidate) => candidate.name === "memory");
      if (!tool) throw new Error("memory tool was not registered");
      const result = await tool.execute(args, {
        sessionID,
        agent: "build",
        messageID: "msg_test",
        id: "call_test",
        signal: new AbortController().signal,
        progress: async () => {},
      });
      return result?.content ?? "";
    },

    async buildSystem(sessionID = "test-session") {
      const parts = await this.buildSystemParts(sessionID);
      return parts.map((part) => part.text).join("\n");
    },

    async buildSystemParts(sessionID = "test-session") {
      const res = await this.runContextHook(sessionID, []);
      return res.system;
    },

    async runContextHook(sessionID = "test-session", messages = []) {
      const hook = sessionHooks.context;
      if (!hook) throw new Error("context hook was not registered");
      const event = {
        sessionID,
        agent: "build",
        model: { providerID: "test", id: "test-model" },
        system: [] as Array<{ type: "text"; text: string }>,
        messages: [...messages],
        options: {},
        tools: {},
      };
      await hook(event);
      return { system: event.system, messages: event.messages };
    },

    async triggerIdle(sessionID = "test-session") {
      const hook = sessionHooks["experimental.idle"];
      if (!hook) throw new Error("experimental.idle hook was not registered");
      await hook({ sessionID, background: [] });
      // 等待后台 void 异步任务完成一个事件循环周期
      await new Promise((r) => setTimeout(r, 40));
    },

    async triggerCompaction(sessionID = "test-session", messages = []) {
      const hook = sessionHooks.compaction;
      if (!hook) throw new Error("compaction hook was not registered");
      const event = {
        sessionID,
        agent: "build",
        model: { providerID: "test", id: "test-model" },
        system: [] as Array<{ type: "text"; text: string }>,
        messages,
        options: {},
        tools: {},
      };
      await hook(event);
      return { system: event.system };
    },

    setSessionMessages(messages: Array<any>) {
      currentSessionMessages = [...messages];
    },

    async emitEvent(event) {
      eventQueue.push(event);
      const wake = wakeEventWaiter;
      wakeEventWaiter = null;
      wake?.();
      await new Promise((r) => setTimeout(r, 10));
    },

    memoryTool() {
      return tools.find((candidate) => candidate.name === "memory");
    },

    cleanup: stop,
  };
}
