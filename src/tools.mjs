import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Workspace } from './workspace.mjs';
import { Terminal } from './terminal.mjs';
import { Audit } from './audit.mjs';
import { Documents, isDocument } from './documents.mjs';

const file = z.string().min(1).max(1024);
const text = z.string().max(1024 * 1024);
const count = z.number().int().min(1).max(200);
const id = z.string().uuid();
const define = (description, input, access) => ({ description, input: z.object(input).strict(), access });
export const definitions = {
  get_config: define('Show permission boundaries for this workspace.', {}, 'read'),
  read_file: define('Read text, DOCX, XLSX or PDF with optional line, row or page slicing.', { path: file, offset: z.number().int().min(0).default(0), length: count.default(200), sheet: z.union([z.string().max(80), z.number().int().min(0)]).optional(), range: z.string().max(120).optional() }, 'read'),
  read_multiple_files: define('Read up to eight UTF-8 files.', { paths: z.array(file).min(1).max(8) }, 'read'),
  write_file: define('Create a file or explicitly replace an existing file.', { path: file, content: text, overwrite: z.boolean().default(false) }, 'write'),
  edit_block: define('Replace an exact block, preserving line endings and checking the occurrence count.', { path: file, oldText: text.min(1), newText: text, expectedOccurrences: count.default(1) }, 'write'),
  write_pdf: define('Create a plain-text PDF with automatic pagination.', { path: file.refine(value => value.toLowerCase().endsWith('.pdf')), content: text, overwrite: z.boolean().default(false) }, 'write'),
  edit_spreadsheet: define('Update a bounded XLSX sheet or cell range.', { path: file.refine(value => value.toLowerCase().endsWith('.xlsx')), range: z.string().min(1).max(120), content: z.array(z.array(z.union([z.string().max(8192), z.number().finite(), z.boolean(), z.null()])).max(200)).min(1).max(200) }, 'write'),
  create_directory: define('Create a directory within the workspace.', { path: file }, 'write'),
  list_directory: define('List directory entries inside the workspace.', { path: file.default('.'), depth: z.number().int().min(1).max(8).default(1) }, 'read'),
  move_file: define('Move a workspace entry to a new destination.', { source: file, destination: file }, 'write'),
  get_file_info: define('Get file size, type and modification time.', { path: file }, 'read'),
  start_search: define('Start a bounded literal file or content search.', { path: file.default('.'), pattern: z.string().min(1).max(256), searchType: z.enum(['files', 'content']).default('files') }, 'read'),
  get_more_search_results: define('Page through search results.', { sessionId: id, offset: z.number().int().min(0).default(0), length: count.default(50) }, 'read'),
  stop_search: define('Discard a search session.', { sessionId: id }, 'read'),
  list_searches: define('List retained search sessions.', {}, 'read'),
  start_process: define('Start a contained shell command on an explicitly enabled macOS device.', { command: z.string().min(1).max(8192), cwd: file.default('.'), timeout_ms: z.number().int().min(100).max(300000).default(30000) }, 'terminal'),
  read_process_output: define('Drain buffered output from a managed session.', { sessionId: id }, 'terminal'),
  interact_with_process: define('Send input to a managed interactive process.', { sessionId: id, input: z.string().max(8192) }, 'terminal'),
  force_terminate: define('Terminate a managed process group.', { sessionId: id }, 'terminal'),
  list_sessions: define('List managed terminal sessions.', {}, 'terminal'),
  list_processes: define('List OR-managed processes.', {}, 'terminal'),
  kill_process: define('Terminate an OR-managed process group by its session handle.', { sessionId: id }, 'terminal'),
  get_recent_tool_calls: define('Return redacted, bounded activity history.', {}, 'read')
};

export function response(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

export function failure(message) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

export function createCore({ root, allowWrite = false, allowTerminal = false, scratchDirectory }) {
  const workspace = new Workspace(root);
  const terminal = new Terminal(workspace, allowTerminal);
  const documents = new Documents(workspace, scratchDirectory);
  const audit = new Audit();
  const searches = new Map();
  const allowed = access => access === 'read' || (access === 'write' && allowWrite) || (access === 'terminal' && terminal.enabled);
  const handlers = {
    get_config: () => ({ scope: 'one workspace', write: allowWrite, terminal: terminal.enabled, maxFileBytes: 1048576 }),
    read_file: ({ path, offset, length, sheet, range }) => isDocument(path)
      ? documents.perform(path, 'read', { offset, length, sheet, range })
      : ({ path, text: workspace.read(path).split('\n').slice(offset, offset + length).join('\n') }),
    read_multiple_files: ({ paths }) => paths.map(path => ({ path, text: workspace.read(path).slice(0, 65536) })),
    write_file: ({ path, content, overwrite }) => {
      if (isDocument(path)) return documents.perform(path, 'write', { content, overwrite });
      workspace.write(path, content, overwrite);
      return { written: true };
    },
    write_pdf: ({ path, content, overwrite }) => documents.perform(path, 'write', { content, overwrite }),
    edit_spreadsheet: ({ path, range, content }) => documents.perform(path, 'edit', { range, content }),
    edit_block: ({ path, oldText, newText, expectedOccurrences }) => isDocument(path)
      ? documents.perform(path, 'edit', { oldText, newText, expectedOccurrences })
      : workspace.edit(path, oldText, newText, expectedOccurrences),
    create_directory: ({ path }) => { workspace.mkdir(path); return { created: true }; },
    list_directory: ({ path, depth }) => workspace.list(path, depth),
    move_file: ({ source, destination }) => { workspace.move(source, destination); return { moved: true }; },
    get_file_info: ({ path }) => workspace.metadata(path),
    start_search: ({ path, pattern, searchType }) => {
      if (searches.size >= 16) throw new Error('Search session limit reached; discard a session');
      const results = [];
      let bytes = 0;
      let truncated = false;
      for (const entry of workspace.list(path, 8)) {
        if (entry.type !== 'file') continue;
        if (results.length >= 1000 || bytes >= 8 * 1024 * 1024) { truncated = true; break; }
        if (searchType === 'files') {
          if (entry.path.includes(pattern)) results.push({ path: entry.path });
          continue;
        }
        let content;
        try { content = workspace.read(entry.path); } catch { continue; }
        bytes += Buffer.byteLength(content);
        for (const [index, line] of content.split('\n').entries()) {
          if (line.includes(pattern)) results.push({ path: entry.path, line: index + 1, text: line.slice(0, 512) });
          if (results.length >= 1000) { truncated = true; break; }
        }
      }
      const sessionId = randomUUID();
      searches.set(sessionId, results);
      return { sessionId, count: results.length, truncated };
    },
    get_more_search_results: ({ sessionId, offset, length }) => {
      const results = searches.get(sessionId);
      if (!results) throw new Error('Unknown search session');
      return { results: results.slice(offset, offset + length), total: results.length };
    },
    stop_search: ({ sessionId }) => ({ stopped: searches.delete(sessionId) }),
    list_searches: () => [...searches].map(([sessionId, results]) => ({ sessionId, count: results.length })),
    start_process: ({ command, cwd, timeout_ms }) => terminal.start(command, cwd, timeout_ms),
    read_process_output: ({ sessionId }) => terminal.read(sessionId),
    interact_with_process: ({ sessionId, input }) => { terminal.interact(sessionId, input); return { sent: true }; },
    force_terminate: ({ sessionId }) => { terminal.terminate(sessionId); return { terminated: true }; },
    kill_process: ({ sessionId }) => { terminal.terminate(sessionId); return { terminated: true }; },
    list_sessions: () => terminal.list(),
    list_processes: () => terminal.list(),
    get_recent_tool_calls: () => audit.list()
  };
  return {
    names: Object.keys(definitions).filter(name => allowed(definitions[name].access)),
    async call(name, raw) {
      const definition = Object.hasOwn(definitions, name) && definitions[name];
      if (!definition || !allowed(definition.access)) {
        audit.record('tool_denied', 'denied');
        return failure('Tool unavailable under device permissions');
      }
      try {
        const input = definition.input.parse(raw);
        const result = response(await handlers[name](input));
        if (Buffer.byteLength(result.content[0].text) > 2 * 1024 * 1024) throw new Error('Output exceeds limit');
        audit.record(name, 'success');
        return result;
      } catch (error) {
        audit.record(name, 'error');
        return failure(error.code || (error instanceof z.ZodError ? 'Invalid tool parameters' : error.message));
      }
    },
    close() { terminal.close(); }
  };
}

export function createMcp(core) {
  const server = new McpServer({ name: 'OR', version: '0.1.0-dev.0' });
  for (const name of core.names) {
    const { description, input } = definitions[name];
    server.registerTool(name, { description, inputSchema: input }, args => core.call(name, args));
  }
  return server;
}
