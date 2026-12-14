/** 拟增的同Pi通用payload叶子；只放协议字段，不校验法律/业务输出。 */
export interface ResponseSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
  strict: true;
}
export type SchemaEndpointFormat = 'chat_completions' | 'responses' | 'messages';

export function applyResponseSchema(
  payload: Record<string, unknown>,
  endpointFormat: SchemaEndpointFormat,
  spec?: ResponseSchemaSpec,
): Record<string, unknown> {
  if (!spec) return payload;
  switch (endpointFormat) {
    case 'chat_completions':
      return { ...payload, response_format: { type: 'json_schema', json_schema: { name: spec.name, schema: spec.schema, strict: true } } };
    case 'responses':
      return { ...payload, text: { ...(payload.text as Record<string, unknown> | undefined), format: { type: 'json_schema', name: spec.name, schema: spec.schema, strict: true } } };
    case 'messages':
      return { ...payload, output_config: { ...(payload.output_config as Record<string, unknown> | undefined), format: { type: 'json_schema', schema: spec.schema } } };
  }
}
