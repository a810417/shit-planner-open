import type { Metadata } from "next";
import { ExploreClient } from "./explore-client";

export const metadata: Metadata = { title: "探索" };

/** 探索首頁：訪客也能看（只能瀏覽，點「開始排這趟」會先請他登入） */
export default function ExplorePage() {
  return <ExploreClient />;
}
