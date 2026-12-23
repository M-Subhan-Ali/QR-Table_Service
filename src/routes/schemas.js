export const messageBody = {
  type: 'object',
  required: ['body'],
  properties: { body: { type: 'string', maxLength: 500, pattern: '\\S' } },
};

export const idParams = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 } },
};
