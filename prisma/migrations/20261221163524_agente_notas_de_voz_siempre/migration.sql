-- Las notas de voz siempre las entiende el agente (ya no es una opción).
UPDATE "ai_agents" SET "respondToVoiceNotes" = true WHERE "respondToVoiceNotes" = false;
