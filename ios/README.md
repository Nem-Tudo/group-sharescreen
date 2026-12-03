# Go Live para iOS (Capacitor)

A mesma ideia do `android/` e do `electron/`: uma **casca em volta do site
publicado**, não uma segunda cópia dele. O `capacitor.config.ts` aponta o
WKWebView para `https://golive.nemtudo.me`; toda a interface e todo o WebRTC
vêm de lá. O que é nativo está em `App/App/`:

| Arquivo | O que faz |
| --- | --- |
| `GoLiveViewController.swift` | Põe a página dentro da área segura (fora do notch e da barra de início) e pinta as faixas em volta com a cor da barra do site. Registra os plugins abaixo. |
| `AppChromePlugin.swift` | Gêmeo do Android: `setColors` (cor das faixas e da barra de status), `haptic` (Taptic Engine), `share` (folha de compartilhar do iOS). |
| `WebAuthPlugin.swift` | Login social com `ASWebAuthenticationSession`: usa os cookies do Safari, pega o retorno `golive://` sozinho e fecha. |
| `AppStorePlugin.swift` | Compras com StoreKit 2 (`lib/appleStore.ts`): produtos, compra com `appAccountToken`, `Transaction.updates` repassado ao site, restaurar, gerenciar assinatura. Sem ele (build antigo) o app não vende nada. |
| `InAppReviewPlugin.swift` | Gêmeo do Android: o pedido de avaliação nativo (`lib/appReview.ts` decide quando). |
| `AppDelegate.swift` | Repassa o token do APNs para o `@capacitor/push-notifications`. |
| `ScreenBroadcastPlugin.swift` | "Compartilhar tela": deixa as instruções para a extensão no App Group, abre a janela "Iniciar transmissão" do iOS e repassa o estado da extensão para o site (`lib/iosScreenBroadcast.ts`). |
| `BackgroundCallPlugin.swift` | Voz em segundo plano: registra a sala como uma chamada no CallKit enquanto a pessoa está nela (`lib/iosBackgroundCall.ts`). |
| `LiveActivityPlugin.swift` | Só a limpeza do card "fulano está ao vivo", que foi removido (dez/2026): ao abrir, o app encerra algum card que ainda esteja no celular e apaga os tokens guardados (`LiveActivityCleanup`, chamado no `AppDelegate`). |
| `FriendLiveAttributes.swift` + `../Widgets/` | Restos do card removido, parados: nada mais inicia um card. Ficaram porque tirar um target do `project.pbxproj` editado à mão é mais arriscado do que deixá-lo quieto. |
| `BroadcastShared.swift` | Chaves do App Group e notificações que o app e a extensão usam; compilado nos dois. |
| `../Broadcast/` | A extensão ReplayKit (Broadcast Upload Extension, `me.nemtudo.golive.broadcast`): entra na sala como outro aparelho da pessoa e envia a tela inteira com WebRTC nativo (pacote `stasel/WebRTC`). Veja `ScreenSession.swift`. **Nunca sobrevive ao app**: veja "A transmissão da tela morre com o app" abaixo. |
| `Info.plist` + `*.lproj/InfoPlist.strings` | Textos de permissão (câmera, microfone, fotos) em pt/en/es, esquema `golive://`, áudio em segundo plano, `ITSAppUsesNonExemptEncryption = false`. |
| `App.entitlements` | Push (`production`) e Sign in with Apple. |
| `PrivacyInfo.xcprivacy` | O manifesto de privacidade que a Apple exige. |

O ícone (`Assets.xcassets/AppIcon.appiconset`) é gerado de `resources/ios/icon.svg`
(o mesmo desenho do `electron/build/icon.png`, redesenhado em vetor para sair
nítido em 1024 px, sem transparência — a Apple recusa ícone com alfa).

## O que mudou no site e na API por causa da App Store

- **O app iOS vende pela Apple** (regra 3.1.1, dez/2026). Os planos, os presentes
  e os anúncios de parceiro são compras da App Store (StoreKit 2,
  `AppStorePlugin.swift` → `lib/appleStore.ts` → API `server/appleIap*.ts`). Pix,
  cartão e qualquer preço do site ficam escondidos no app (`data-sells-web`);
  `/pro` vira a vitrine da Apple (`components/AppleStorePanel.tsx`).
  - A API confere cada compra pela assinatura da Apple (`server/appleJws.ts`,
    cadeia presa na Apple Root CA G3) e aplica no plano. Renovação, cancelamento,
    reembolso e cobrança falhada chegam pelas **App Store Server Notifications V2**
    em `POST /premium/apple/notifications`.
  - Uma assinatura da Apple nunca é sobrescrita pelo site e vice-versa: o site
    recusa comprar/trocar plano enquanto a da Apple renova (`appleManaged`), e a
    Apple não é oferecida a quem tem assinatura de cartão ativa.
  - Experiment `ios-price-up` (target user, só `ios-app`, 0%): quem está nele
    recebe os produtos `.p15`, 15% mais caros, para compensar a taxa. A API decide
    a lista; o app só mostra.
  - Build antigo, sem o plugin, continua sem vender nada (regra 3.1.3(f)): o CSS só
    mostra as vendas quando o `<html>` tem `data-iap`.
  - Fora do app ninguém muda.
- **"Continuar com a Apple"** (regra 4.8, obrigatória porque o app tem login com
  Google/Discord). No app iOS aparece sempre; no resto é o experiment
  `apple-login` (0%). Excluir a conta ou desconectar a Apple revoga o acesso na
  Apple (regra 5.1.1(v)). Código: `sharescreen-api/server/oauth.ts`.
- **Push no iPhone** vai direto para a Apple (APNs), sem Firebase:
  `sharescreen-api/server/apnsSender.ts`, assinaturas `kind: "apns"`.

## Passo a passo (uma vez só)

### 1. Instalar o pacote iOS do Capacitor

```bash
cd sharescreen
npm install @capacitor/ios@8.5.1
```

Depois faça commit do `package.json` e do `package-lock.json` — o build no
GitHub roda `npm ci` e precisa dele no lock.

### 2. Apple Developer (developer.apple.com → Certificates, Identifiers & Profiles)

1. **Identifiers → App IDs → +**: Bundle ID explícito `me.nemtudo.golive`.
   Marque **Push Notifications** e **Sign in with Apple** (deixe "Enable as a
   primary App ID").
2. **Identifiers → Services IDs → +**: `me.nemtudo.golive.signin` (é o login com
   Apple pela web/API). Marque **Sign in with Apple → Configure**: Primary App ID
   = `me.nemtudo.golive`; Domains = `apigolive.nemtudo.me`; Return URL =
   `https://apigolive.nemtudo.me/auth/oauth/apple/callback` (tem que bater com o
   `OAUTH_CALLBACK_BASE` da API).
3. **Keys → +**: um nome qualquer, marque **Apple Push Notifications service
   (APNs)** e **Sign in with Apple** (configure com o App ID acima). Baixe o
   `.p8` — **só dá para baixar uma vez**. Anote o Key ID.
4. Anote o **Team ID** (canto de cima da página "Membership").
5. **Identifiers → App Groups → +**: `group.me.nemtudo.golive` (é por onde o
   app conversa com a extensão de compartilhar tela).
6. Abra o App ID `me.nemtudo.golive` e marque **App Groups → Configure →**
   `group.me.nemtudo.golive`. Salve (o iOS avisa que o perfil muda; tudo bem).
7. **Identifiers → App IDs → +**: Bundle ID explícito
   `me.nemtudo.golive.broadcast` (a extensão), com **App Groups →**
   `group.me.nemtudo.golive`. Nenhuma outra capacidade.

8. **Identifiers → App IDs → +**: Bundle ID explícito
   `me.nemtudo.golive.widgets` (o card "ao vivo"), sem nenhuma capacidade.

   O build com assinatura automática costuma criar 5-8 sozinho; feitos à mão,
   não tem como ele travar neles. O card usa a mesma chave do APNs do passo 3.

### 3. Variáveis da API (produção)

No `.env` da `sharescreen-api` em produção:

```
APNS_KEY=<conteúdo do .p8; pode ser em uma linha com \n, ou base64>
APNS_KEY_ID=<Key ID>
APNS_TEAM_ID=<Team ID>
APPLE_SIGNIN_CLIENT_ID=me.nemtudo.golive.signin
```

A mesma chave serve para os dois (a API usa `APNS_KEY`/`APNS_KEY_ID`/`APNS_TEAM_ID`
para o login também). Sem elas, o push no iPhone e o botão da Apple ficam
desligados, sem quebrar nada.

Compras pela Apple (`server/appleIap.ts`):

```
APPLE_BUNDLE_ID=me.nemtudo.golive          # padrão; só mude se o Bundle ID mudar
APPLE_IAP_TOKEN_SECRET=<texto aleatório longo>  # liga compra à conta; sem ele usa o JWT_SECRET. Nunca troque depois de lançar.
APPLE_IAP_KEY_ID=<Key ID da chave "In-App Purchase">
APPLE_IAP_ISSUER_ID=<Issuer ID>
APPLE_IAP_PRIVATE_KEY=<conteúdo do .p8; uma linha com \n, ou base64>
APPLE_IAP_ALLOW_SANDBOX=1                  # TestFlight e a revisão da Apple compram em sandbox; "0" recusa
APPLE_IAP_ANNOUNCE_SANDBOX=0               # "1" avisa compras sandbox no Discord como venda
```

Sem as três `APPLE_IAP_KEY_ID/ISSUER_ID/PRIVATE_KEY` as compras funcionam (o app
manda a transação assinada), mas a API não consegue reconsultar uma assinatura
na Apple quando uma notificação se perde. A chave é criada em **App Store Connect
→ Usuários e acesso → Integrações → Compra dentro do app → +**.

### 4. App Store Connect (appstoreconnect.apple.com)

1. **Apps → + → Novo app**: iOS, nome (se "Go Live" estiver ocupado, algo como
   "GoLive: Compartilhar Tela"), idioma principal Português (Brasil), Bundle ID
   `me.nemtudo.golive`, SKU qualquer (ex.: `golive-ios`).
2. **Usuários e acesso → Integrações → App Store Connect API → +**: função
   **Admin** (precisa ser Admin para o build criar o certificado de distribuição
   sozinho). Baixe o `.p8`, anote Key ID e Issuer ID.
3. **Negócios (Acordos, impostos e bancos)**: aceite o **Paid Applications
   Agreement** e preencha banco e impostos. Sem isso nenhum produto fica à venda.
   Inscreva-se no **App Store Small Business Program** (taxa de 15% em vez de 30%;
   no Brasil, 10% + 5% de processamento).
4. **Produtos**: `node scripts/apple-iap-products.mjs` (na pasta `web/`) lista os
   38 produtos com o preço de hoje do site e o +15%. No app → **Monetização**:
   - **Assinaturas → Grupo** "Go Live Pro": as 12 assinaturas. Níveis: Ultra = 1,
     Max = 2, Pro = 3 (o `.p15` no mesmo nível do seu par). Duração 1 mês / 1 ano.
   - **Compras dentro do app → Consumível**: os 12 presentes (`gift.*`) e os 14
     anúncios (`partner.*`).
   - Em cada um: nome exibido e descrição em pt-BR (e en/es se quiser), preço com o
     Brasil como país base no ponto mais perto do preço alvo, e uma captura de
     tela para a revisão (a vitrine do `/pro` no app serve).
   - Os produtos vão para revisão junto com a primeira versão que vende: marque-os
     na página da versão, em "Compras dentro do app e assinaturas".
5. **Informações do app → App Store Server Notifications**: URL de produção e de
   sandbox = `https://apigolive.nemtudo.me/premium/apple/notifications`, versão 2.

### 5. Segredos do GitHub (repositório → Settings → Secrets and variables → Actions)

| Segredo | Valor |
| --- | --- |
| `APPLE_TEAM_ID` | Team ID |
| `ASC_KEY_ID` | Key ID da chave da **App Store Connect API** (passo 4.2, não a do APNs) |
| `ASC_ISSUER_ID` | Issuer ID |
| `ASC_KEY_P8` | conteúdo inteiro do `.p8` dessa chave |

## Publicar uma versão

1. Crie a tag como sempre (`npm run release`), que vira a versão do app.
2. GitHub → **Actions → Release iOS app → Run workflow**, com a tag (ex.:
   `v1.1.1`). Ele compila num Mac do GitHub, assina e sobe para o App Store
   Connect. O número do build é o número da execução.
3. Uns 10-30 min depois o build aparece no **TestFlight**. Instale pelo app
   TestFlight no iPhone e teste antes de mandar para revisão.
4. Na página da versão no App Store Connect, escolha o build e **Enviar para
   revisão**.

## O que preencher na ficha da App Store (primeira vez)

- **Capturas de tela**: iPhone 6,9" (1320 × 2868). Pelo menos 3: lista de salas,
  uma chamada com câmera, o chat/grupo. Preço que aparecer tem que ser o da Apple.
- **URL de suporte** e **URL da política de privacidade**: as páginas do site
  (`/terms`).
- **Privacidade do app** (as mesmas respostas do `PrivacyInfo.xcprivacy`):
  coleta e-mail, nome, ID do usuário e conteúdo do usuário (mensagens, fotos),
  todos vinculados à identidade, só para funcionalidade; dados de uso não
  vinculados, para análise. **Não** rastreia.
- **Classificação etária**: marque que tem conteúdo gerado por usuários e
  chat/comunicação entre usuários.
- **Notas para a revisão** (importante — a maioria das recusas vem daqui):
  - Uma **conta de teste** (usuário e senha) que já tenha um grupo e uma sala.
  - Explicar onde comprar no app (Você → Go Live Pro) e que a conta de teste
    compra em sandbox. Veja o texto em `APP_STORE_LISTING.md`.
  - Onde estão denunciar/bloquear usuário (exigência da regra 1.2 para apps com
    chat) e a exclusão de conta (Você → Excluir conta).

## Limitações conhecidas

- **Compartilhar tela** passa pela extensão `Broadcast/`, não pela página (o
  WKWebView não tem `getDisplayMedia`). Está atrás do experiment
  `ios-screen-share` (0%); sem ele, o botão cai na câmera como antes. Limites:
  até 8 espectadores ao mesmo tempo, imagem limitada a 1280×720 e 24 fps (a
  extensão morre acima de ~50 MB de memória). **Som da tela**: experiment
  `ios-screen-audio` (0%) + o switch "Som da tela" no menu ⋯; a extensão manda o
  som dos apps (`.audioApp`, nunca o microfone) por um audio device próprio do
  WebRTC (`Broadcast/ReplayAudioDevice.swift`), no mesmo stream da imagem.
  Para testar: ligue o experiment para a sua conta no admin e instale pelo
  TestFlight — só dá para testar num iPhone de verdade.
- **A transmissão da tela morre com o app.** A extensão é outro processo, e o
  iOS deixa ela rodando depois que o app é fechado — com a pessoa já fora da
  sala. Isso não pode acontecer, então são quatro travas: o app pede para parar
  ao fechar (`applicationWillTerminate` e `sceneDidDisconnect` →
  `BroadcastShared.requestStop`); sair da sala no app para a transmissão
  (`stopIOSScreenBroadcastOnLeave`), mesmo com outro aparelho da pessoa na sala;
  a extensão confere a cada meio segundo se o processo do app ainda existe
  (`kill(pid, 0)` com o PID que o app deixou junto da configuração) e encerra
  na hora se não existir; e, ao encerrar, ela avisa a sala ("leave") antes de
  fechar a conexão, e o servidor não segura a saída de uma transmissão de
  iPhone (`shouldHoldDeparture`). O app só suspenso atrás de outro app (o uso
  normal) continua vivo e não encerra nada. Se o iOS matar o app suspenso para
  liberar memória, a transmissão acaba junto — de propósito.
- **Prévia da própria tela**: com a transmissão no ar, o quadro do próprio
  iPhone na sala mostra a tela de verdade — umas 3 fotos por segundo que a
  extensão deixa no App Group só enquanto o app está na frente pedindo
  (`setSelfPreview`), sem codificador nem conexão a mais. O quadro
  "Conectando à transmissão…" da própria extensão não aparece mais no celular
  de onde ela sai (ela nunca manda vídeo para ele).
- **Segundo plano**: com o experiment `ios-background-call` (0%), estar numa
  sala registra uma chamada no sistema (CallKit, `BackgroundCallPlugin.swift`):
  o iOS mantém o app vivo atrás de outros apps e na tela bloqueada, com
  microfone e som; o mudo e o desligar do sistema são o microfone e o "Sair" da
  sala. A voz continua na página — se o WebKit silenciar a captura ao sair da
  tela, o plugin religa. A câmera o iOS sempre para em segundo plano.
  CallKit não pode ser usado na China continental: lá o plugin não liga (e
  convém tirar a China da disponibilidade do app).
- **iPhone apenas** (`TARGETED_DEVICE_FAMILY = 1`): no iPad o app roda em modo de
  compatibilidade. Liberar iPad exige capturas de tela de iPad na ficha.
- **Não dá para compilar nem testar neste PC** (Windows): o build é sempre pelo
  GitHub Actions. Para depurar com cabo, só num Mac: `npm run ios:open`.

## Scripts

```bash
npm run ios:sync   # cap sync ios — copia config e lista de plugins para o projeto
npm run ios:open   # sync e abre no Xcode (só no Mac)
```
