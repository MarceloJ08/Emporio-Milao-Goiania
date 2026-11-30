# Empório Milão · The Signature Entrance

Protótipo isolado da entrada cinematográfica. A transição revela o HTML, os estilos e as fotografias da home publicada, copiados para esta pasta. As listas dinâmicas são estáticas na demonstração. Conta, sacola, cadastro e filtros não executam operações da loja.

## Visualizar localmente

Na raiz do repositório, execute:

```powershell
python -m http.server 4173 --bind 127.0.0.1 --directory "prototypes/signature-entrance"
```

Abra [o protótipo](http://127.0.0.1:4173/) no navegador. Recarregue a página ou use **Rever introdução** no rodapé para repetir. **Pular introdução** e **Esc** liberam a loja imediatamente. O servidor local usa Python e os recursos estão incluídos. Use **Ctrl+C** para parar o servidor que você iniciou.

## Decisões

- GSAP Core 3.13.0 local e uma cena em CSS 3D. As folhas giram pelas bordas externas, o batente fica fora da rotação e a cena avança no eixo Z. A home permanece em sua posição original.
- Uma única textura da porta é usada para o enquadramento atual. A imagem vertical entra em viewports até a proporção de 4:5. As fotos originais foram comprimidas em WebP com as dimensões intactas. A textura vertical tem 208.224 bytes e a horizontal tem 245.922 bytes.
- A marca oficial é uma cópia exata do SVG publicado, que incorpora um WebP. A assinatura usa uma máscara progressiva e o reflexo respeita a silhueta da marca.
- A abertura aguarda a decodificação das fotos da primeira dobra ou o prazo dessa espera. A timeline nominal dura 2,72 s e se ajusta à preparação para mirar cerca de 3 s no total. O limite independente é 3,8 s. Preferência por movimento reduzido, falha de recurso, mudança de enquadramento durante a cena e acesso direto a uma âncora liberam a home.
- Nenhum script da loja é carregado. Alguns links públicos mantêm o destino original e podem sair da demonstração quando acionados.

## Validação

Playwright com Microsoft Edge, em servidor local.

- Abertura completa em 1440 × 900, 390 × 844, 768 × 1024 e 1920 × 800. As folhas giraram em sentidos opostos, a cena avançou no eixo Z, e cada viewport solicitou uma única textura da porta. Nos percursos completos, a home ficou acessível de 3,20 a 3,41 s após a navegação.
- Validados o botão de pular, Tab e Esc, foco devolvido ao título, movimento reduzido antes e durante a entrada, link interno e mudança de orientação.
- Validadas falhas simuladas na foto, na logo, no GSAP e no CSS, além de script bloqueado, JavaScript desligado e ausência de requisições externas durante a reprodução.
- No primeiro ensaio desktop, o p95 dos intervalos entre quadros foi de 67 ms. Nas duas repetições desktop e nos demais tamanhos, ficou em torno de 17 ms. São medições sintéticas do Edge em modo headless.

## Limitações

- A projeção usa fotos frontais. As bordas das folhas, a luz e o deslocamento da cena simulam a profundidade.
- Em telas muito estreitas, o recorte central pode levar parte do batente para fora da viewport. Em telas maiores que a imagem horizontal, há ampliação da textura.
- A validação usa Chromium no Windows e emulação de tamanhos. Safari/iOS, Android físico e métricas de campo dependem de teste em dispositivos reais.

[Fonte visual da home](https://emporio-milao-goiania.vercel.app/) · [Licença do GSAP](https://gsap.com/community/standard-license/)
