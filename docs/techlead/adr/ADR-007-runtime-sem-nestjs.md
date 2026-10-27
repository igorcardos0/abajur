# ADR-007: Backend como runtime Node no Electron, sem NestJS

- Status: Proposto · Data: 2026-10-27

## Contexto
O padrão do time para APIs é NestJS. Aqui não há API de rede pública. O backend se resume ao ingestor, ao servidor de controle dos hooks, ao host do SDK e ao IPC.

## Decisão
- Módulos TypeScript no processo principal, com injeção de dependência simples por construtor.
- Contratos zod em `packages/contracts`, validados nas duas pontas do IPC.
- `node:http` mínimo, só para o endpoint de controle dos hooks.
- Erros no formato do RFC 9457 também nas respostas IPC.

## Alternativas
- **NestJS dentro do Electron.** Peso e complexidade sem benefício para um único endpoint.
- **Fastify.** Possível, mas desnecessário para uma única rota.

## Consequências
- Menos dependências e boot mais rápido.
- O lead-backend aplica os padrões de qualidade do time sem o framework.
