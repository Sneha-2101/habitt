import HeaderClient from "./HeaderClient";
import CartSync from "./CartSync";
import { getSettings } from "@/lib/settings";
import { getStoreDisplayName } from "@/lib/store-identity";

export default async function Header() {
  const settings = await getSettings();
  const storeName = getStoreDisplayName(settings);
  return (
    <>
      <HeaderClient storeName={storeName} />
      <CartSync />
    </>
  );
}
