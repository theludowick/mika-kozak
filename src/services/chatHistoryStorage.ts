// On-device persistence for the "Ask" chat feature. Scoped per user id so a
// shared device (multiple staff logging into the same phone) never shows one
// person's conversation to another. Capped by serialized size (not message
// count) since messages vary a lot — a reference/image-heavy assistant reply
// is much bigger than a one-line question.
import AsyncStorage from '@react-native-async-storage/async-storage';

const MAX_BYTES = 5 * 1024 * 1024; // 5MB
const KEY_PREFIX = 'mika_chat_history:';

export async function loadChatHistory<T>(userId: string): Promise<T[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY_PREFIX + userId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export async function saveChatHistory<T>(userId: string, messages: T[]): Promise<void> {
  try {
    let trimmed = messages;
    let serialized = JSON.stringify(trimmed);
    // Oldest-evicted-first: drop from the front until it fits, one at a time
    // rather than a binary search — history arrays are small enough (dozens,
    // not thousands, of messages) that this is cheap.
    while (byteLength(serialized) > MAX_BYTES && trimmed.length > 1) {
      trimmed = trimmed.slice(1);
      serialized = JSON.stringify(trimmed);
    }
    await AsyncStorage.setItem(KEY_PREFIX + userId, serialized);
  } catch {
    // Non-fatal — chat still works in-memory for this session even if
    // on-device persistence fails (storage full, serialization error, etc).
  }
}

function byteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}
