import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Workspace } from './workspace.mjs';
import { Terminal } from './terminal.mjs';
import { Audit } from './audit.mjs';
import { Documents, isDocument } from './documents.mjs';
import { Searches } from './searches.mjs';

const file = z.string().min(1).max(1024);
const text = z.string().max(1024 * 1024);
const count = z.number().int().min(1).max(200);
const id = z.string().uuid();
const cell = z.union([z.string().max(8192), z.number().finite(), z.boolean(), z.null()]);
const cells = z.array(z.array(cell).max(200)).min(1).max(200);
const pdfOperations = z.array(z.discriminatedUnion('type', [
  z.object({ type: z.literal('delete'), pageIndexes: z.array(z.number().int().min(0).max(199)).min(1).max(200) }).strict(),
  z.object({ type: z.literal('insert'), pageIndex: z.number().int().min(0).max(200), markdown: text.optional(), sourcePdfPath: file.optional() }).strict()
])).min(1).max(20);
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
function imageContent(workspace, name) {
  const mimeType = imageTypes[path.extname(name).toLowerCase()];
  if (!mimeType) return null;
  const bytes = workspace.readBuffer(name);
  const valid = mimeType === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : mimeType === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : mimeType === 'image/gif' ? ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())
    : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!valid) throw new Error('Invalid image signature');
  return { image: { type: 'image', mimeType, data: bytes.toString('base64') } };
}
const define = (description, input, access) => ({ description, input: z.object(input).strict(), access });
export const definitions = {
  get_config: define('Show permission boundaries for this workspace.', {}, 'read'),
  set_config_value: define('Adjust bounded read line limits without changing device permissions.', { key: z.literal('fileReadLineLimit'), value: count }, 'write'),
  read_file: define('Read text, images, DOCX, XLSX or PDF with optional line, row or page slicing.', { path: file, offset: z.number().int().min(-200).max(1000000).default(0), length: count.optional(), isUrl: z.literal(false).optional(), sheet: z.union([z.string().max(80), z.number().int().min(0)]).optional(), range: z.string().max(120).optional() }, 'read'),
  read_multiple_files: define('Read up to eight UTF-8 files.', { paths: z.array(file).min(1).max(8) }, 'read'),
  write_file: define('Create a file or explicitly replace an existing file.', { path: file, content: text, overwrite: z.boolean().default(false), mode: z.enum(['rewrite', 'append']).optional() }, 'write'),
  edit_block: define('Replace an exact block, preserving line endings and checking the occurrence count.', { path: file.optional(), file_path: file.optional(), oldText: text.min(1).optional(), old_string: text.min(1).optional(), newText: text.optional(), new_string: text.optional(), expectedOccurrences: count.optional(), expected_replacements: count.optional(), range: z.string().max(120).optional(), content: cells.optional() }, 'write'),
  write_pdf: define('Create a plain-text PDF or insert and delete pages in an existing PDF.', { path: file.refine(value => value.toLowerCase().endsWith('.pdf')), content: z.union([text, pdfOperations]), overwrite: z.boolean().default(false) }, 'write'),
  edit_spreadsheet: define('Update a bounded XLSX sheet or cell range.', { path: file.refine(value => value.toLowerCase().endsWith('.xlsx')), range: z.string().min(1).max(120), content: cells }, 'write'),
  create_directory: define('Create a directory within the workspace.', { path: file }, 'write'),
  list_directory: define('List directory entries inside the workspace.', { path: file.default('.'), depth: z.number().int().min(1).max(8).default(1) }, 'read'),
  move_file: define('Move a workspace entry to a new destination.', { source: file, destination: file }, 'write'),
  get_file_info: define('Get file size, type and modification time.', { path: file }, 'read'),
  start_search: define('Start a bounded literal file or content search.', { path: file.default('.'), pattern: z.string().min(1).max(256), searchType: z.enum(['files', 'content']).default('files'), filePattern: z.string().max(256).optional(), ignoreCase: z.boolean().default(true), includeHidden: z.boolean().default(false), maxResults: z.number().int().min(1).max(1000).default(1000), timeout_ms: z.number().int().min(100).max(30000).default(15000) }, 'read'),
  get_more_search_results: define('Page through search results.', { sessionId: id, offset: z.number().int().min(-1000).default(0), length: count.default(50) }, 'read'),
  stop_search: define('Discard a search session.', { sessionId: id }, 'read'),
  list_searches: define('List retained search sessions.', {}, 'read'),
  start_process: define('Start a contained shell command on an explicitly enabled macOS device.', { command: z.string().min(1).max(8192), cwd: file.default('.'), timeout_ms: z.number().int().min(100).max(300000).default(30000) }, 'terminal'),
  read_process_output: define('Read new output or page retained process output.', { sessionId: id, offset: z.number().int().min(-200).max(1000000).optional(), length: count.optional() }, 'terminal-read'),
  interact_with_process: define('Send input to a managed interactive process.', { sessionId: id, input: z.string().max(8192) }, 'terminal'),
  force_terminate: define('Terminate a managed process group.', { sessionId: id }, 'terminal'),
  list_sessions: define('List managed terminal sessions.', {}, 'terminal-read'),
  list_processes: define('List OR-managed processes.', {}, 'terminal-read'),
  kill_process: define('Terminate an OR-managed process group by its session handle.', { sessionId: id }, 'terminal'),
  get_usage_stats: define('Show counts of recent local tool activity.', {}, 'read'),
  get_recent_tool_calls: define('Return redacted, bounded activity history.', {}, 'read')
};

export function requiresApproval(name) { return !['read', 'terminal-read'].includes(definitions[name]?.access); }

export function response(value) {
  if (value?.image) return { content: [value.image] };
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
  const searches = new Searches(workspace, documents);
  let fileReadLineLimit = 200;
  const allowed = access => access === 'read' || (access === 'write' && allowWrite) || ((access === 'terminal' || access === 'terminal-read') && terminal.enabled);
  const handlers = {
    get_config: () => ({ scope: 'one workspace', write: allowWrite, terminal: terminal.enabled, maxFileBytes: 1048576, fileReadLineLimit }),
    set_config_value: ({ value }) => { fileReadLineLimit = value; return { updated: true }; },
    read_file: ({ path, offset = 0, length = fileReadLineLimit, sheet, range }) => {
      if (isDocument(path)) return documents.perform(path, 'read', { offset, length, sheet, range });
      const image = imageContent(workspace, path);
      if (image) return image;
      const lines = workspace.read(path).split('\n');
      return { path, text: (offset < 0 ? lines.slice(offset) : lines.slice(offset, offset + length)).join('\n') };
    },
    read_multiple_files: async ({ paths }) => {
      const results = [];
      for (const path of paths) results.push({ path, ...await handlers.read_file({ path, length: 50 }) });
      return results;
    },
    write_file: ({ path, content, overwrite, mode }) => {
      const exists = fs.existsSync(workspace.resolve(path, true));
      if (isDocument(path)) return documents.perform(path, 'write', { content, overwrite: overwrite || mode === 'rewrite', mode });
      if (mode === 'append' && exists) content = workspace.read(path) + content;
      workspace.write(path, content, exists && (overwrite || mode === 'rewrite' || mode === 'append'));
      return { written: true };
    },
    write_pdf: ({ path, content, overwrite }) => typeof content === 'string'
      ? documents.perform(path, 'write', { content, overwrite })
      : documents.perform(path, 'edit_pdf', { operations: content }),
    edit_spreadsheet: ({ path, range, content }) => documents.perform(path, 'edit', { range, content }),
    edit_block: (args) => {
      const name = args.path ?? args.file_path;
      if (!name) throw new Error('File path required');
      if (args.range && args.content) return documents.perform(name, 'edit', { range: args.range, content: args.content });
      const oldText = args.oldText ?? args.old_string;
      const newText = args.newText ?? args.new_string;
      const expectedOccurrences = args.expectedOccurrences ?? args.expected_replacements ?? 1;
      if (!oldText || newText === undefined) throw new Error('Old and new text required');
      return isDocument(name) ? documents.perform(name, 'edit', { oldText, newText, expectedOccurrences }) : workspace.edit(name, oldText, newText, expectedOccurrences);
    },
    create_directory: ({ path }) => { workspace.mkdir(path); return { created: true }; },
    list_directory: ({ path, depth }) => workspace.list(path, depth),
    move_file: ({ source, destination }) => { workspace.move(source, destination); return { moved: true }; },
    get_file_info: ({ path }) => workspace.metadata(path),
    start_search: args => searches.start(args),
    get_more_search_results: ({ sessionId, offset, length }) => searches.page(sessionId, offset, length),
    stop_search: ({ sessionId }) => ({ stopped: searches.stop(sessionId) }),
    list_searches: () => searches.list(),
    start_process: ({ command, cwd, timeout_ms }) => terminal.start(command, cwd, timeout_ms),
    read_process_output: ({ sessionId, offset, length }) => terminal.read(sessionId, offset, length),
    interact_with_process: ({ sessionId, input }) => { terminal.interact(sessionId, input); return { sent: true }; },
    force_terminate: ({ sessionId }) => { terminal.terminate(sessionId); return { terminated: true }; },
    kill_process: ({ sessionId }) => { terminal.terminate(sessionId); return { terminated: true }; },
    list_sessions: () => terminal.list(),
    list_processes: () => terminal.list(),
    get_usage_stats: () => ({ counts: audit.list().reduce((counts, event) => { counts[event.action] = (counts[event.action] ?? 0) + 1; return counts; }, {}) }),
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
        if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024) throw new Error('Output exceeds limit');
        audit.record(name, 'success');
        return result;
      } catch (error) {
        audit.record(name, 'error');
        return failure(error.code || (error instanceof z.ZodError ? 'Invalid tool parameters' : error.message));
      }
    },
    close() { searches.close(); terminal.close(); }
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
