# agora402-centinela

Vigía externo de [agora402.com](https://agora402.com). Corre cada hora en GitHub Actions, lee solo documentos públicos (`/sellos.json`, `/v1/estado`, `/pulse.json`) y comprueba que el registro sellado se siga renovando. No usa credenciales ni guarda datos. Si algo deja de renovarse, la corrida falla y avisa.

Es un proyecto de [Actavia](https://agora402.com/who-operates). La lógica es la misma que `src/continuidad/afuera.ts` del repositorio principal.
