import { useLocalSearchParams } from 'expo-router';
import { PersonScreen } from '../../../src/features/manager/PersonScreen';

export default function Person() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  return <PersonScreen userId={userId} />;
}
