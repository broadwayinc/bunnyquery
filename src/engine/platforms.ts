/**
 * The AI platforms a project can run on: the first segment of the `ai_agent` option, the name
 * of the project's client secret, and the `platform` every request, history read and run
 * record carries. Everything that has to know "is this one of ours" or "where does it live"
 * asks here.
 *
 * Two families, by the format of the request and of the stored answer:
 *   claude                   Anthropic Messages
 *   openai, grok, gemini     OpenAI Responses. Grok speaks it. Gemini does not: its request is
 *                            written in it and marked `_skapi_wire`, and skapi's worker
 *                            translates on the way out and back (infra provider_wire.py). So a
 *                            stored Gemini turn reads like an OpenAI one everywhere.
 */
export type AiPlatformName = 'claude' | 'openai' | 'gemini' | 'grok';

export const AI_PLATFORMS: AiPlatformName[] = ['claude', 'openai', 'gemini', 'grok'];

export const GEMINI_INTERACTIONS_API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GROK_RESPONSES_API_URL = 'https://api.grok.com/v1/responses';

/** The address a chat turn or an indexing pass is sent to. A project's history is listed by it. */
const PLATFORM_API_URL: Record<AiPlatformName, string> = {
	claude: 'https://api.anthropic.com/v1/messages',
	openai: 'https://api.openai.com/v1/responses',
	gemini: GEMINI_INTERACTIONS_API_URL,
	grok: GROK_RESPONSES_API_URL,
};

export function isAiPlatform(value: any): value is AiPlatformName {
	return typeof value === 'string' && AI_PLATFORMS.indexOf(value as AiPlatformName) !== -1;
}

/** The value itself when it is a platform, else 'claude' (what an unknown one always fell to). */
export function asAiPlatform(value: any): AiPlatformName {
	return isAiPlatform(value) ? value : 'claude';
}

/** True for the platforms whose requests and answers are in the Responses format. */
export function isResponsesPlatform(value: any): boolean {
	return isAiPlatform(value) && value !== 'claude';
}

export function platformApiUrl(value: any): string {
	return PLATFORM_API_URL[asAiPlatform(value)];
}
