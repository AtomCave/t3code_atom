import { useGT } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { BluetoothSection } from "./components/BluetoothSection";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsHardwareRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen title={gt`Hardware`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <BluetoothSection />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
