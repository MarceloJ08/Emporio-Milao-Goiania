# Empório Milão · The Signature Entrance

Demonstração local da entrada e da home estática. Para reproduzir, execute este comando na raiz do repositório.

```powershell
python -m http.server 4197 --bind 127.0.0.1 --directory "prototypes/signature-entrance"
```

Abra a [nova entrada](http://127.0.0.1:4197/) ou a [versão anterior completa](http://127.0.0.1:4197/anterior/). Recarregue para repetir. **Pular introdução** e **Esc** dão acesso imediato à home. Os scripts, as fontes e as imagens são locais. Alguns links da demonstração abrem a loja pública quando acionados.

## Da gravação à reconstrução

- **Assinatura.** No MP4 recebido, o monograma aparece primeiro e as letras surgem conforme uma borda vertical percorre a imagem. O novo material usa o alfa, as cores e o relevo aparente do arquivo oficial. Uma fonte larga ilumina primeiro as partes polidas e um reflexo estreito atravessa o ouro. Cada metade da marca acompanha a madeira desde o primeiro grau de abertura.
- **Portas.** Na gravação, uma faixa luminosa ocupa a emenda ainda fechada. Em seguida, a navegação aparece acima das folhas que recuam. Agora cada folha abre na direção do visitante a partir de uma dobradiça externa. Frente, verso e espessura compartilham o mesmo eixo. A iluminação da adega já presente na home fornece a luz difusa da fresta. O teste de profundidade conserva a oclusão pelos batentes.
- **Travessia.** O avanço começa com as folhas em movimento. A madeira próxima passa pela lente primeiro, as laterais internas permanecem no quadro e a câmera cruza o centro do vão. A home é o próprio HTML inscrito no fundo dessa perspectiva. No último quadro, ele atinge as dimensões normais e recupera a interação.

A coreografia nominal ocupa 5,2 s. A fotografia fechada sustenta a preparação. A marca começa a receber luz em 1,05 s, as dobradiças partem em 2,64 s e o avanço começa em 2,79 s. Mantive o GSAP local para o tempo e usei WebGL 2 nativo para a geometria, os materiais e a oclusão, com uma chamada de desenho por quadro alterado. A primeira inspeção levou a estender a presença das folhas na travessia e a concentrar a luz âmbar nos cantos da fresta.

## Evidência visual

| Enquadramento | Reprodução capturada no Edge | 12 quadros da timeline |
| --- | --- | --- |
| Desktop · 1440 × 900 | [Gravação MP4](validacao/desktop.mp4) | [Ver quadros](validacao/quadros-desktop.jpg) |
| Mobile · 390 × 844 CSS | [Gravação MP4](validacao/mobile.mp4) | [Ver quadros](validacao/quadros-mobile.jpg) |

Os vídeos registram apresentações reais do navegador e incluem a chegada à home. As pranchas usam pausas em instantes definidos para comparar enquadramentos. A geometria do cabeçalho, título, galeria e botão flutuante coincidiu antes e depois da liberação da home nos dois tamanhos.

## Primeira execução

O rastreamento da versão anterior no Edge mostrou 212 ms de layout durante a preparação e trabalho de rasterização da GPU já durante a assinatura. A nova entrada espera a decodificação das imagens, o primeiro desenho da GPU e a apresentação das folhas fechadas antes de mover a cena. A superfície de desenho usa até dois pixels por pixel CSS e aproximadamente 1,9 milhão de pixels no total.

Em processos novos do Edge 158, medi os intervalos entre `requestAnimationFrame` durante a reprodução, sem gravação simultânea. Cada condição abaixo tem uma amostra.

| Ensaio | p95 | Maior intervalo | Navegação até a home |
| --- | ---: | ---: | ---: |
| Anterior, desktop a frio | 18 ms | 405 ms | 3,87 s |
| Nova, desktop a frio | 18 ms | 90 ms | 7,62 s |
| Nova, desktop em recarga | 18 ms | 284 ms | 5,34 s |
| Nova, mobile a frio | 18 ms | 89 ms | 6,99 s |
| Nova, mobile em recarga | 18 ms | 247 ms | 5,32 s |

A preparação concentra parte do custo na fotografia imóvel. Ainda houve picos isolados, inclusive em recargas. O p95 resume a cadência e não expressa esses piores quadros. Cada enquadramento solicitou apenas seu WebP de porta.

## Acessibilidade, falhas e limites

Foram exercitados teclado, foco no título após pular, movimento reduzido antes e durante a entrada, âncora direta, rotação, menu mobile e recuperação de falhas em foto, logo, CSS, JavaScript e contexto gráfico. JavaScript desativado ou WebGL 2 indisponível dão acesso direto à home. Um limite independente de 8 s libera a página se a preparação ou a reprodução travar. Tablet (768 × 1024) e ultrawide (1920 × 800) também completaram o percurso.

O storyboard mostra a linha “Nova Suíça”. A entrada segue o recorte visível do SVG oficial fornecido, que traz o monograma e “Empório Milão”. As fotografias frontais e a arte raster incorporada ao SVG delimitam o detalhe em aproximações. As faces laterais reaproveitam a madeira da foto. Conferi a igualdade dos arquivos de portas, marca, estilos da loja, fontes e dependência local com a cópia anterior, além do HTML da home. A validação mobile usou emulação no Edge para Windows. Safari/iOS e aparelhos Android físicos ficam fora dessas medições.
