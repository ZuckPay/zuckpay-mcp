# Política de Segurança

## Reportando vulnerabilidades

Encontrou uma vulnerabilidade no zuckpay-mcp ou na API ZuckPay?

- **NÃO** abra issue pública com detalhes exploráveis.
- Escreva para **suporte@zuckpay.com.br** com o assunto "Segurança: zuckpay-mcp". Não é preciso ter conta na ZuckPay.
- Quem já é cliente também pode avisar pelo painel (chat/ticket), marcando como "segurança".
- Inclua: versão do pacote, passos de reprodução e impacto estimado. Não envie credenciais reais, suas ou de terceiros.

Responderemos o mais rápido possível e daremos crédito na correção, se desejado.

## Garantias de projeto

Este servidor foi desenhado com as seguintes invariantes — qualquer quebra delas é considerada vulnerabilidade:

1. Credenciais nunca aparecem em: argumentos de processo, stdout/stderr, resultados de tool, mensagens de erro ou repositório.
2. Toda string que sai do processo passa por máscara de segredos (client_id, client_secret e suas formas base64).
3. Nenhum campo fornecido pelo modelo chega à API sem validação zod estrita; o corpo é montado por allowlist.
4. Requisições POST (que movimentam dinheiro) jamais são repetidas automaticamente.
5. Não existe tool de saque: ela não é registrada, nem com `ZUCKPAY_ENABLE_WITHDRAW=true`.
6. Dados de cartão (PAN/CVV) não trafegam por este servidor em hipótese alguma.
7. Os limites da conexão (somente leitura, valor máximo, divisão da venda) são conferidos no código, antes de cada POST, e nenhum parâmetro de tool os altera.
8. O registro de ações nunca contém argumentos, dados do comprador, credencial nem token.
9. O processo não usa `eval`, `child_process`, nem escreve em disco; é 100% stateless.

## Escopo

Este repositório cobre apenas o cliente MCP. Vulnerabilidades da plataforma e da API da ZuckPay devem ser reportadas pelos mesmos canais, mas são tratadas pela equipe da plataforma.
