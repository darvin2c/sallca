# El PR y el sí

## El PR

Título: `tipo(scope): lo que cambia para la persona`. Cuerpo en palabras simples, con estas secciones:

```markdown
## El problema
## Qué cambia
## Lo que no cambia
## Decisiones y límites que quedan
## Cómo se ve
## Cómo se probó
## Al desplegar
```

- **«Cómo se ve»** lleva las capturas de la etapa 7, una fila por pantalla con 1440 y 390 lado a lado. Si no cambia ninguna, dice «Sin pantallas nuevas ni cambiadas».
- **«Cómo se probó»** dice lo ejecutado y lo que no, con el resumen de la pasada y lo que contestó la Ayuda sobre lo nuevo. Nada simulado cuenta como prueba de que funciona con un proveedor real, ni la QA como prueba de que una clínica o una tienda real lo encuentre fácil. Lo que halló `security-review` no se cuenta aquí, ni ya corregido: GitHub guarda cada edición del PR. Se le dice al usuario en el chat.
- **«Al desplegar»** dice la migración y todo paso a mano.
- El PR enlaza el lienzo, si lo hay y se puede abrir desde fuera.

## Las capturas

GitHub no deja subir imágenes desde la consola. Van a una rama huérfana propia, `capturas/<nombre de la rama del PR>`, nunca a la rama del PR: `git worktree add --detach` en el scratchpad, `git checkout --orphan`, copiar, commit y push. Los nombres son `01-<pantalla>-1440.png` y se enlazan con `https://github.com/<repo>/raw/capturas/<rama>/<archivo>.png`. Después de editar el PR, se abre cada enlace para comprobar que carga.

## Ponerse al día con `main`

Varias sesiones unen a la vez. Antes de pedir el sí, `git fetch` y, si `main` avanzó, `git merge origin/main`, sin reescribir commits. Si chocan los números de ADR o de migración, se toma el siguiente libre; la migración se vuelve a generar sobre lo de `main`, con un `when` mayor en el journal. Se espera el CI otra vez.

## El resumen para pedir el sí

```markdown
**Listo para unir: <qué cambia, en una frase>**

- **Para quien lo usa:** <qué notará recepción, el clínico, caja, quien vende o la persona atendida>
- **Se quitó:** <lo que sacó la simplificación>
- **Se comprobó:** <pruebas, CI>
- **Las pantallas:** <cuáles se miraron, a 1440 y 390, con el enlace a «Cómo se ve»>
- **La QA:** <qué encontró la pasada, qué se corrigió y qué repitió el verificador. En la administración, lo que se recorrió>
- **La crítica de UX:** <si es como el lienzo, pantalla por pantalla; lo que encontró y cómo quedó>
- **La Ayuda:** <qué se le preguntó y si contestó bien, o por qué no aplica>
- **No se comprobó:** <lo que falta, sin suavizar>
- **Agentes:** <resultado frente a la versión anterior, o por qué no aplica>
- **Lo que corregiste:** <en qué prueba o regla quedó cada corrección>
- **Al desplegar:** <migración y pasos a mano, o nada>

Al unir se despliega a producción. ¿Lo uno?
```
