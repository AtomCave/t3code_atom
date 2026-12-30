import { useGT } from "gt-react-native";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { SettingsSection } from "./SettingsSection";

export function BluetoothSection() {
  const gt = useGT();
  return (
    <SettingsSection title={gt`Bluetooth`}>
      <ListRowLayout
        icon="antenna.radiowaves.left.and.right"
        label={gt`BLE connections`}
        description={gt`Device connections will be available in a future update.`}
      />
    </SettingsSection>
  );
}
