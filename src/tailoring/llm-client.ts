import Anthropic from '@anthropic-ai/sdk';

export interface LlmClient {
  /** Retorna o texto bruto da resposta (esperado: um objeto JSON). */
  complete(input: { system: string; user: string; maxTokens?: number }): Promise<string>;
}

export class AnthropicLlmClient implements LlmClient {
  private client: Anthropic;
  constructor(
    private model = process.env.JOBPILOT_MODEL ?? 'claude-sonnet-5-5',
    apiKey = process.env.ANTHROPIC_API_KEY,
  ) {
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY ausente (defina no .env)');
    this.client = new Anthropic({ apiKey });
  }

  async complete({ system, user, maxTokens = 4000 }: { system: string; user: string; maxTokens?: number }) {
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    });
    return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  }
}

/** Extrai o primeiro objeto JSON de uma resposta (tolera cercas ```json). */
export function extractJson(raw: string): unknown {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('resposta do LLM sem JSON');
  return JSON.parse(raw.slice(start, end + 1));
}
