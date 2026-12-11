# Caixa do Estúdio · Raquel Arte Tattoo

App de fluxo de caixa: entradas, retoques grátis, gastos com material, retiradas e relatórios.
Roda na Cloudflare Pages, com banco D1. Não tem etapa de build.

## Configuração na Cloudflare

1. **Banco:** Workers & Pages → D1 → Create database → nome `caixa-raquel`.
2. **Projeto:** Workers & Pages → Create → Pages → Connect to Git → este repositório.
   - Framework preset: None · Build command: (vazio) · Build output directory: `/`
3. Depois do primeiro deploy, abra o projeto → Settings:
   - **Bindings** → Add → D1 database → Variable name `DB` → banco `caixa-raquel`
   - **Variables and Secrets** → Add → tipo *Secret* → nome `APP_PASSWORD` → a senha da Raquel
4. Deployments → no último deploy, **Retry deployment**, para pegar as configurações.

As tabelas são criadas sozinhas no primeiro acesso.
Se o app abrir sem a API (por exemplo, como arquivo solto), ele entra em modo demonstração, com dados de exemplo.

## Trocar a senha

Settings → Variables and Secrets → editar `APP_PASSWORD` → refazer o deploy. Os celulares conectados precisam entrar de novo.
