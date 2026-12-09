# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim
WORKDIR /app
COPY coach.mjs ./
COPY <<'JS' /app/groq.mjs
import {makeServer, payload} from './coach.mjs';

const key = process.env.GROQ_API_KEY;
const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
if (!key) throw new Error('GROQ_API_KEY manquante');

async function generateAnswer(input) {
  const {instructions} = payload(input, model);
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'},
    signal: AbortSignal.timeout(24000),
    body: JSON.stringify({
      model,
      messages: [
        {role: 'system', content: instructions + ' Réponds en JSON avec title, reflection et action, trois chaînes.'},
        {role: 'user', content: input.situation}
      ],
      response_format: {type: 'json_object'},
     reasoning_effort: 'low',
max_completion_tokens: 1200
    })
  });
  if (!response.ok) throw new Error('Groq indisponible');
  const result = await response.json();
  return JSON.parse(result.choices[0].message.content);
}

makeServer({token: process.env.SHIFT_ACCESS_TOKEN, generateAnswer})
  .listen(Number(process.env.PORT || '10000'), '0.0.0.0');
JS
USER node
CMD ["node", "groq.mjs"]
