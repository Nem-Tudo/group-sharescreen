Você vai configurar o app **Go Live** no App Store Connect, no meu navegador, onde já estou logado. É bastante coisa: siga as partes na ordem, confira cada uma antes de passar para a próxima e me mande um resumo no fim.

**Dados do app**
- Nome: Go Live
- Apple ID do app: `6842553000`
- Bundle ID: `me.nemtudo.golive`
- SKU: `golive-ios`
- Idioma principal: Português (Brasil)
- Página do app: https://appstoreconnect.apple.com/apps/6842553000

## Regras (importantes)

- **Nunca envie nada para revisão** ("Enviar para revisão", "Add for Review", "Submit"). Eu envio depois de testar.
- **Não aceite contratos nem termos e não preencha banco ou impostos.** Se aparecer um aviso de contrato pendente, me avise e continue no que der.
- Não crie nem revogue chaves de API, não apague nada e não mude o preço do app (é grátis).
- Se algo já existir com o mesmo ID ou nome, **não duplique**. Confira se está igual ao que peço aqui e corrija só o que estiver diferente.
- Se uma tela pedir algo que não está aqui (telefone, e-mail, uma decisão minha), pare essa parte, anote a pergunta e siga para a próxima. Junte todas as perguntas no fim.
- A Apple só aceita preços fixos. Escolha sempre o **mais perto** do preço alvo, com **Brasil (BRL)** como país/região base, e deixe os outros países no ajuste automático da Apple.
- Se um produto pedir "captura de tela para revisão", **pule**: ainda não tenho o app instalado para tirar. Ele vai ficar com "metadados ausentes", e está tudo bem.

## Parte 1. Notificações do servidor

Em **Informações do app** (https://appstoreconnect.apple.com/apps/6842553000/distribution/info), seção **App Store Server Notifications**:
- URL de produção: `https://apigolive.nemtudo.me/premium/apple/notifications`, versão 2
- URL de sandbox: a mesma, versão 2

Na mesma página, se estiverem vazios:
- Categoria principal: **Redes sociais**
- Categoria secundária: **Entretenimento**
- Direitos de conteúdo: "Não, o app não contém, mostra nem acessa conteúdo de terceiros"
- **Classificação etária**: no questionário, marque **Sim** só para "Conteúdo gerado por usuários" e "Mensagens/chat entre usuários". Todo o resto é **Não/Nenhum**: violência, conteúdo sexual, jogos de azar, acesso irrestrito à web, etc.

## Parte 2. Assinaturas (12 produtos)

Em **Monetização → Assinaturas** (https://appstoreconnect.apple.com/apps/6842553000/distribution/subscriptions):

1. Crie **um** grupo de assinaturas com o nome de referência `Go Live Pro`. Na localização Português (Brasil) do grupo, o nome exibido é `Go Live Pro`.
2. Dentro dele, crie as 12 assinaturas abaixo. O **ID do produto** tem que ser **exatamente** igual, porque o código do app depende dele.
3. Para cada uma, preencha:
   - **Nome de referência**
   - **Duração** (1 mês ou 1 ano)
   - **Preço**: Brasil como base, o ponto mais perto do alvo
   - **Localização Português (Brasil)**: nome exibido e descrição
4. **Níveis do grupo** (a ordem de nível): **Ultra = nível 1** (topo), **Max = nível 2**, **Pro = nível 3**. A versão `.p15` fica no **mesmo nível** do seu par. Se a tela pedir uma ordem linear, use: ultra.yearly, ultra.yearly.p15, ultra.monthly, ultra.monthly.p15, max.yearly, max.yearly.p15, max.monthly, max.monthly.p15, pro.yearly, pro.yearly.p15, pro.monthly, pro.monthly.p15.

| ID do produto | Nome de referência | Duração | Preço alvo | Nome exibido | Descrição |
| --- | --- | --- | --- | --- | --- |
| `me.nemtudo.golive.pro.monthly` | Pro mensal | 1 mês | R$ 5,99 | Go Live Pro | Verificado, 4K 120 fps e sem anúncios |
| `me.nemtudo.golive.pro.yearly` | Pro anual | 1 ano | R$ 59,90 | Go Live Pro | Verificado, 4K 120 fps e sem anúncios |
| `me.nemtudo.golive.max.monthly` | Pro Max mensal | 1 mês | R$ 14,99 | Go Live Pro Max | Tudo do Pro e muito mais |
| `me.nemtudo.golive.max.yearly` | Pro Max anual | 1 ano | R$ 149,90 | Go Live Pro Max | Tudo do Pro e muito mais |
| `me.nemtudo.golive.ultra.monthly` | Pro Ultra mensal | 1 mês | R$ 24,99 | Go Live Pro Ultra | O plano mais completo do Go Live |
| `me.nemtudo.golive.ultra.yearly` | Pro Ultra anual | 1 ano | R$ 249,90 | Go Live Pro Ultra | O plano mais completo do Go Live |
| `me.nemtudo.golive.pro.monthly.p15` | Pro mensal (+15%) | 1 mês | R$ 6,89 | Go Live Pro | Verificado, 4K 120 fps e sem anúncios |
| `me.nemtudo.golive.pro.yearly.p15` | Pro anual (+15%) | 1 ano | R$ 68,89 | Go Live Pro | Verificado, 4K 120 fps e sem anúncios |
| `me.nemtudo.golive.max.monthly.p15` | Pro Max mensal (+15%) | 1 mês | R$ 17,24 | Go Live Pro Max | Tudo do Pro e muito mais |
| `me.nemtudo.golive.max.yearly.p15` | Pro Max anual (+15%) | 1 ano | R$ 172,39 | Go Live Pro Max | Tudo do Pro e muito mais |
| `me.nemtudo.golive.ultra.monthly.p15` | Pro Ultra mensal (+15%) | 1 mês | R$ 28,74 | Go Live Pro Ultra | O plano mais completo do Go Live |
| `me.nemtudo.golive.ultra.yearly.p15` | Pro Ultra anual (+15%) | 1 ano | R$ 287,39 | Go Live Pro Ultra | O plano mais completo do Go Live |

Não ative oferta de teste grátis, oferta introdutória nem preço promocional. Se aparecer "Disponibilidade", deixe todos os países.

## Parte 3. Compras avulsas: consumíveis (26 produtos)

Em **Monetização → Compras dentro do app** (https://appstoreconnect.apple.com/apps/6842553000/distribution/iaps), crie cada um como **Consumível**, com:
- **ID do produto** exato
- **Nome de referência**
- **Preço** (Brasil base)
- **Localização Português (Brasil)**: nome exibido e descrição

**Presentes** (dão um plano para outra pessoa). Descrição de todos: `Dá o plano de presente para alguém`

| ID do produto | Nome de referência | Preço alvo | Nome exibido |
| --- | --- | --- | --- |
| `me.nemtudo.golive.gift.pro.monthly` | Presente Pro mensal | R$ 5,99 | Presente: Pro (1 mês) |
| `me.nemtudo.golive.gift.pro.yearly` | Presente Pro anual | R$ 59,90 | Presente: Pro (1 ano) |
| `me.nemtudo.golive.gift.max.monthly` | Presente Pro Max mensal | R$ 14,99 | Presente: Pro Max (1 mês) |
| `me.nemtudo.golive.gift.max.yearly` | Presente Pro Max anual | R$ 149,90 | Presente: Pro Max (1 ano) |
| `me.nemtudo.golive.gift.ultra.monthly` | Presente Pro Ultra mensal | R$ 24,99 | Presente: Pro Ultra (1 mês) |
| `me.nemtudo.golive.gift.ultra.yearly` | Presente Pro Ultra anual | R$ 249,90 | Presente: Pro Ultra (1 ano) |
| `me.nemtudo.golive.gift.pro.monthly.p15` | Presente Pro mensal (+15%) | R$ 6,89 | Presente: Pro (1 mês) |
| `me.nemtudo.golive.gift.pro.yearly.p15` | Presente Pro anual (+15%) | R$ 68,89 | Presente: Pro (1 ano) |
| `me.nemtudo.golive.gift.max.monthly.p15` | Presente Pro Max mensal (+15%) | R$ 17,24 | Presente: Pro Max (1 mês) |
| `me.nemtudo.golive.gift.max.yearly.p15` | Presente Pro Max anual (+15%) | R$ 172,39 | Presente: Pro Max (1 ano) |
| `me.nemtudo.golive.gift.ultra.monthly.p15` | Presente Pro Ultra mensal (+15%) | R$ 28,74 | Presente: Pro Ultra (1 mês) |
| `me.nemtudo.golive.gift.ultra.yearly.p15` | Presente Pro Ultra anual (+15%) | R$ 287,39 | Presente: Pro Ultra (1 ano) |

**Anúncios de parceiro**. Descrição de todos: `Seu anúncio exibido no Go Live`

| ID do produto | Nome de referência | Preço alvo | Nome exibido |
| --- | --- | --- | --- |
| `me.nemtudo.golive.partner.24h` | Anúncio 24 horas | R$ 199,00 | Anúncio no Go Live (24 horas) |
| `me.nemtudo.golive.partner.48h` | Anúncio 48 horas | R$ 379,00 | Anúncio no Go Live (48 horas) |
| `me.nemtudo.golive.partner.3d` | Anúncio 3 dias | R$ 558,00 | Anúncio no Go Live (3 dias) |
| `me.nemtudo.golive.partner.4d` | Anúncio 4 dias | R$ 736,00 | Anúncio no Go Live (4 dias) |
| `me.nemtudo.golive.partner.5d` | Anúncio 5 dias | R$ 913,00 | Anúncio no Go Live (5 dias) |
| `me.nemtudo.golive.partner.7d` | Anúncio 7 dias | R$ 999,00 | Anúncio no Go Live (7 dias) |
| `me.nemtudo.golive.partner.30d` | Anúncio 30 dias | R$ 3.694,00 | Anúncio no Go Live (30 dias) |
| `me.nemtudo.golive.partner.24h.p15` | Anúncio 24 horas (+15%) | R$ 228,85 | Anúncio no Go Live (24 horas) |
| `me.nemtudo.golive.partner.48h.p15` | Anúncio 48 horas (+15%) | R$ 435,85 | Anúncio no Go Live (48 horas) |
| `me.nemtudo.golive.partner.3d.p15` | Anúncio 3 dias (+15%) | R$ 641,70 | Anúncio no Go Live (3 dias) |
| `me.nemtudo.golive.partner.4d.p15` | Anúncio 4 dias (+15%) | R$ 846,40 | Anúncio no Go Live (4 dias) |
| `me.nemtudo.golive.partner.5d.p15` | Anúncio 5 dias (+15%) | R$ 1.049,95 | Anúncio no Go Live (5 dias) |
| `me.nemtudo.golive.partner.7d.p15` | Anúncio 7 dias (+15%) | R$ 1.148,85 | Anúncio no Go Live (7 dias) |
| `me.nemtudo.golive.partner.30d.p15` | Anúncio 30 dias (+15%) | R$ 4.248,10 | Anúncio no Go Live (30 dias) |

No fim desta parte, abra as duas listas (assinaturas e compras avulsas) e confira que existem **12 + 26 = 38** IDs, sem erro de digitação.

## Parte 4. Privacidade do app

Em **Privacidade do app** (https://appstoreconnect.apple.com/apps/6842553000/distribution/privacy):
- URL da política de privacidade: `https://golive.nemtudo.me/terms`
- Coleta de dados: **Sim, coletamos dados**. Marque estes:

| Tipo de dado | Vinculado ao usuário | Usado para rastreamento | Finalidade |
| --- | --- | --- | --- |
| Informações de contato → E-mail | Sim | Não | Funcionalidade do app |
| Informações de contato → Nome | Sim | Não | Funcionalidade do app |
| Identificadores → ID do usuário | Sim | Não | Funcionalidade do app |
| Compras → Histórico de compras | Sim | Não | Funcionalidade do app |
| Conteúdo do usuário → Outro conteúdo do usuário | Sim | Não | Funcionalidade do app |
| Localização → Localização aproximada | Não | Não | Análise |
| Dados de uso → Interação com o produto | Não | Não | Análise |

- Rastreamento: **Não**.
- Depois de responder, **publique** as respostas de privacidade, se a tela pedir. Isso não é envio para revisão.

## Parte 5. TestFlight

Em **TestFlight** (https://appstoreconnect.apple.com/apps/6842553000/testflight/ios):
1. Crie um **grupo de teste interno** chamado `Equipe`.
2. Adicione a minha conta (o usuário logado) como testador e ative o acesso automático aos builds novos.
3. Se o build mais recente pedir "Informações de conformidade de exportação" ou de criptografia, responda que o app **não usa criptografia além da isenta** (o app já declara `ITSAppUsesNonExemptEncryption = false`).
4. Anote o **número da versão** e do **build** mais recentes que aparecerem (ex.: 1.1.14 (1)).

**Testador sandbox** (Usuários e acesso → Sandbox → Testadores, em https://appstoreconnect.apple.com/access/users/sandbox):
- Crie um testador com país **Brasil**.
- O e-mail não pode ser de uma conta Apple existente. **Me pergunte qual e-mail usar** e a senha, não invente.

## Parte 6. Página da versão

Abra a versão iOS que está em "Preparar para envio" (hoje aparece como **1.0**):

1. **Número da versão**: troque para o mesmo número da versão do build mais recente que você anotou no TestFlight (ex.: `1.1.14`). A Apple só deixa escolher um build com o mesmo número.
2. **Texto promocional:**
   ```
   Entre numa sala, assista ao que seus amigos estão transmitindo e converse por voz, câmera e chat. Grátis e sem complicação.
   ```
3. **Descrição:**
   ```
   O Go Live é o lugar para assistir junto e conversar em grupo.

   Alguém compartilha a tela do computador — um filme, um jogo, uma aula, um trabalho — e todo mundo na sala assiste ao vivo, com voz, câmera e chat. No iPhone você entra em qualquer sala com um toque, assiste em tela cheia e participa da conversa.

   SALAS
   • Salas públicas para encontrar gente nova, e salas privadas com código para os amigos
   • Assista às transmissões em alta qualidade, inclusive com o som da transmissão
   • Fale pelo microfone, ligue a câmera ou só converse pelo chat
   • Veja quem está na sala e quem está falando

   GRUPOS E CONVERSAS
   • Grupos com canais de texto e salas próprias, para a sua turma ou comunidade
   • Conversas privadas com amigos
   • Notificações quando alguém chama você ou fala com você

   PERFIL E AMIGOS
   • Escolha seu nome de exibição e sua foto
   • Adicione amigos e veja quando eles estão online
   • Bloqueie quem você não quer por perto

   GO LIVE PRO
   • Assinatura opcional, mensal ou anual: selo de verificado, transmissões em até 4K 120 fps, sem anúncios e mais
   • Cobrada pela sua conta da Apple e renovada automaticamente; cancele quando quiser nos Ajustes do iPhone

   FEITO PARA FUNCIONAR
   • Entre com sua conta Go Live, com a Apple, com o Google ou com o Discord
   • A mesma conta funciona no iPhone, no computador e no navegador

   Termos de uso e privacidade: https://golive.nemtudo.me/terms
   Termos de uso da Apple (EULA): https://www.apple.com/legal/internet-services/itunes/dev/stdeula/
   ```
4. **Palavras-chave:**
   ```
   assistir junto,chamada,vídeo,chat,grupo,sala,transmissão,amigos,voz,live,câmera,reunião
   ```
5. **URL de suporte:** `https://golive.nemtudo.me/suporte`
6. **URL de marketing:** `https://golive.nemtudo.me`
7. **Copyright:** `2026 Go Live`
8. **Build:** escolha o build mais recente, se o número bater.
9. **Compras dentro do app e assinaturas:** nesta versão, adicione **todos os 38 produtos** criados nas partes 2 e 3.
10. **Informações para a revisão:**
    - Login necessário: **Sim**. Deixe usuário e senha em branco e **me pergunte** qual conta de teste usar.
    - Contato (nome, telefone, e-mail): **me pergunte**.
    - Notas, em inglês:
    ```
    Go Live is a free group video-call and chat app (VoIP): people join rooms, talk by voice, camera and text, and watch a screen that another participant shares from a computer.

    TEST ACCOUNT
    The demo account above is already a member of a group with messages and has a room. You can also create a new account or use Sign in with Apple.

    IN-APP PURCHASES (Guidelines 3.1.1 / 3.1.2)
    Everything sold in the app uses Apple in-app purchase:
    - Go Live Pro, Pro Max and Pro Ultra: auto-renewable subscriptions (monthly or yearly) in one subscription group. Open the "Você" tab > "Go Live Pro". Restore Purchases and Manage Subscription are on the same screen, with the renewal terms, Terms of Use / Privacy and Apple's EULA.
    - Gifts: consumable purchases that give a plan to another person (a link or a friend).
    - Partner ads: consumable purchases that pay for an ad shown on Go Live (reviewed by our team before it runs).
    People who subscribed on our website before keep their benefits in the app (Guideline 3.1.3(b)); the app shows no other payment method and no link to buy elsewhere.

    USER-GENERATED CONTENT (Guideline 1.2)
    - Block a user: open their profile and tap "Bloquear".
    - Report a user: open their profile and tap "Denunciar" (in the profile header it sits in the "⋯" menu, next to "Bloquear") (choose a reason, optional details). Report a message: long-press it (or right-click) in a group chat or a direct message and choose "Denunciar mensagem". After reporting, the app offers to block the person too.
    - Reports reach our moderators at once (admin panel + push notification). We review every report within 24 hours, remove the content and ban the account when it breaks the rules.
    - Moderation: banned-word filter, automatic flood protection, and account/IP bans by our moderators. Contact: https://golive.nemtudo.me/suporte (our Discord server).

    ACCOUNT DELETION (Guideline 5.1.1(v))
    "Você" tab > Settings > "Excluir conta". It deletes the account and revokes Sign in with Apple.

    BACKGROUND AUDIO
    The "audio" background mode keeps a call going when the app goes to the background: while the person is in a room they keep talking and hearing it from other apps or the lock screen.
    ```
11. **Capturas de tela:** pule, eu tiro no iPhone depois.
12. **Salve** (botão "Salvar"). **Não** envie para revisão.

## No fim, me mande

1. **Uma tabela** com cada parte (1 a 6): feito, parcial ou não feito, e o motivo do que faltou.
2. **Os 38 produtos** com o preço que você escolheu em reais para cada um. Destaque os que ficaram mais de R$ 0,50 longe do alvo.
3. **As perguntas** que ficaram para mim: e-mail do sandbox, conta de teste, contato, etc.
4. **Avisos** que a Apple mostrou, como contrato pendente ou metadados faltando.
