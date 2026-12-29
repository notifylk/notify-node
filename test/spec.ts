// Reads the spec snapshot (spec/openapi.yaml) at test time, so fixtures follow its examples.
import { parse } from 'yaml';
import source from '../spec/openapi.yaml?raw';

// biome-ignore lint/suspicious/noExplicitAny: the spec is untyped JSON.
type Node = any;

export const spec: Node = parse(source);

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

export interface SpecOperation {
  operationId: string;
  method: string;
  /** The path template, e.g. `/contacts/{id}`. */
  path: string;
  summary: string;
  /** Whether it was declared under `webhooks` (sent by the API), not `paths`. */
  webhook: boolean;
  /** The example of the `{id}` path parameter, if the path has one. */
  pathId: string | undefined;
  /** Query parameters, `$ref`s resolved. */
  query: Node[];
  /** Whether the operation takes an `Idempotency-Key` header. */
  idempotent: boolean;
  /** The request body schema, if any. */
  requestSchema: Node | undefined;
  /** The request body's named examples, if any. */
  requestExamples: Record<string, unknown>;
  /** The lowest 2xx status and its JSON schema (none for `204`). */
  success: { status: number; schema: Node | undefined };
}

/** Follows `$ref`s within the spec. */
export function deref(node: Node): Node {
  let current = node;
  while (current && typeof current === 'object' && typeof current.$ref === 'string') {
    current = current.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((parent: Node, key: string) => parent[key], spec);
  }
  return current;
}

function operationsIn(group: Node, webhook: boolean): SpecOperation[] {
  const operations: SpecOperation[] = [];
  for (const [path, item] of Object.entries<Node>(group ?? {})) {
    for (const method of METHODS) {
      const operation = item[method];
      if (operation === undefined) {
        continue;
      }
      const parameters: Node[] = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map(
        deref,
      );
      const content = deref(operation.requestBody)?.content?.['application/json'];
      const status = Object.keys(operation.responses)
        .filter((code) => /^2\d\d$/.test(code))
        .map(Number)
        .sort((a, b) => a - b)[0] as number;
      const response = deref(operation.responses[String(status)]);
      operations.push({
        operationId: operation.operationId,
        method: method.toUpperCase(),
        path,
        summary: operation.summary,
        webhook,
        pathId: parameters
          .filter((parameter) => parameter.in === 'path')
          .map((parameter) => example(parameter.schema) as string)[0],
        query: parameters.filter((parameter) => parameter.in === 'query'),
        idempotent: parameters.some(
          (parameter) => parameter.in === 'header' && parameter.name === 'Idempotency-Key',
        ),
        requestSchema: content?.schema,
        requestExamples: Object.fromEntries(
          Object.entries<Node>(content?.examples ?? {}).map(([name, example]) => [
            name,
            deref(example).value,
          ]),
        ),
        success: { status, schema: response?.content?.['application/json']?.schema },
      });
    }
  }
  return operations;
}

/** Every operation in the spec: `paths`, then `webhooks`. */
export const operations: SpecOperation[] = [
  ...operationsIn(spec.paths, false),
  ...operationsIn(spec.webhooks, true),
];

/**
 * An example value for a schema, built from the spec's own `example` / `examples` (and
 * `default` / `enum` where it has none), like the reference docs render it.
 */
export function example(input: Node): unknown {
  const schema = deref(input);
  if (schema === undefined || schema === true) {
    return {};
  }
  if ('example' in schema) {
    return schema.example;
  }
  if (Array.isArray(schema.examples) && schema.examples.length > 0) {
    return schema.examples[0];
  }
  if ('default' in schema) {
    return schema.default;
  }
  if (Array.isArray(schema.allOf)) {
    // Earlier members win: a later member only narrows (e.g. makes a field required).
    const parts = schema.allOf.map(example);
    return parts.every(isObject) ? Object.assign({}, ...parts.reverse()) : parts[0];
  }
  if (Array.isArray(schema.oneOf)) {
    const option = schema.oneOf.map(deref).find((member: Node) => member.type !== 'null');
    return example(option);
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.find((value: unknown) => value !== null) ?? null;
  }
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes('null')) {
    return null;
  }
  switch (types[0]) {
    case 'object':
      return Object.fromEntries(
        Object.entries<Node>(schema.properties ?? {}).map(([key, property]) => [
          key,
          example(property),
        ]),
      );
    case 'array':
      return [example(schema.items)];
    case 'integer':
    case 'number':
      return schema.minimum ?? 1;
    case 'boolean':
      return false;
    default:
      return 'string';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
