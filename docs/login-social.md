# Login do Orbit

O login local por usuário e senha continua disponível. Em **Configurações → Minha conta**, o proprietário da conta pode conectar Google e Microsoft à identidade Orbit já existente. Projetos, tarefas, permissões e vínculo Telegram continuam na mesma conta. Não há associação automática por e-mail nem cadastro público de usuários. Se não existir vínculo, a autenticação social não concede acesso a uma conta com e-mail semelhante.

## Configuração inicial

Um administrador abre **Configurações → Minha conta → Configurar Google e Microsoft** e cadastra o aplicativo em cada provedor. As URLs de retorno exatas aparecem na tela; cadastre-as antes de salvar as credenciais. Depois use **Conectar Google** ou **Conectar Microsoft**, escolha sua identidade no provedor e confirme o retorno ao Orbit. A partir daí os botões correspondentes aparecem na tela de entrada. Se você esqueceu a senha local, mantenha sua sessão Orbit aberta para fazer a vinculação.

- **Google:** crie um cliente OAuth do tipo Aplicativo da Web no [Google Cloud](https://console.cloud.google.com/auth/clients), configure o consentimento e adicione suas contas de teste enquanto o aplicativo estiver em teste. Informe Client ID e Client secret na tela privada do Orbit.
- **Microsoft:** registre um aplicativo no [Microsoft Entra](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade). Escolha os tipos de conta apropriados (pessoais e corporativas para `common`). Para retorno HTTP localhost, use Aplicativos móveis e de área de trabalho, sem segredo. Para HTTPS, use a plataforma Web e informe o segredo. Cadastre a URL exibida pelo Orbit.

O escopo solicitado é apenas `openid profile email`. Este login não libera GitHub, Azure Boards, arquivos do Google ou Microsoft Graph. Client IDs e chaves são configuração deste servidor e não acompanham o pacote de distribuição. As chaves ficam em `social-login.json` na pasta de dados, em texto claro com as permissões da pasta; não são retornadas ao navegador nem enviadas ao histórico/chat.

O código usa Authorization Code com PKCE S256, state de uso único com dez minutos de validade, cookie HttpOnly SameSite=Lax para vincular o navegador, nonce e validação da assinatura RSA/JWKS, emissor, audiência e expiração do ID token. Uma vinculação exige que a sessão Orbit original ainda esteja válida. Tokens de acesso/refresh não são persistidos. O login final cria uma sessão Orbit HttpOnly SameSite=Strict (Secure em HTTPS).

## HTTPS

HTTP em localhost é destinado ao computador que executa o Orbit. Para login social pelo celular, use um domínio HTTPS aceito pelos provedores, resolvendo para este servidor, certificado confiável no aparelho e a mesma URL cadastrada nos aplicativos. O Google não aceita IP privado como retorno. Apenas gerar um certificado para um IP privado não resolve essa restrição. Um certificado autossinado não é automaticamente confiável em outro aparelho.

O servidor aceita um segundo listener HTTPS configurado em `<dados>/network.json`, preservando HTTP na porta habitual:

```json
{
  "lanAddress": "192.168.0.147",
  "https": {
    "origin": "https://127.0.0.1:5443",
    "key": "tls/orbit-key.pem",
    "cert": "tls/orbit-cert.pem"
  }
}
```

Para um domínio próprio, substitua origin e forneça certificado/chave para esse nome. Libere no Firewall somente a interface e a sub-rede necessárias. O Orbit valida host, origem, protocolo e interface, sem confiar em cabeçalhos de proxy. Não encaminhe a porta para a internet sem uma implantação HTTPS apropriada.

No PowerShell 7, `./scripts/create-local-certificate.ps1 -LanAddress IP` gera um certificado de servidor para localhost, 127.0.0.1 e o IP informado, válido por um ano. A opção `-TrustCurrentUser` adiciona confiança neste certificado apenas no Windows do usuário atual. O certificado **não** é autoridade certificadora. O script não substitui arquivos existentes. Nunca compartilhe `orbit-key.pem`; o certificado público é `orbit-cert.pem`.

Referências: [Google OAuth Web](https://developers.google.com/identity/protocols/oauth2/web-server), [Microsoft OIDC](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc), [URLs de retorno Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url).
