import { ExternalLink } from 'lucide-react';
import { GuardianAccountLink } from './PortalStaff';
import { AcademicRequestsSettings } from './AcademicRequestsSettings';
import { type CollectionSettings as Settings } from '../shared/billing';
import { useResource } from './api';
import { CollectionSettingsForm } from './CollectionSettings';
import { SettingsSection } from './FormControls';
import { IntegrationDirectory } from './IntegrationDirectory';
import type { Route } from './navigation';
import { PageHeading } from './PageHeading';
import type { AnimateSplit } from './splitViewMotion';

export function AcademySettings({
  scope,
  prefix,
  version,
  route,
  animateSplit,
}: {
  scope: string;
  prefix: string;
  version: string;
  route: Route;
  animateSplit: AnimateSplit;
}) {
  if (route.section === 'guardians') return <div className="school-page academy-settings"><PageHeading title="보호자 계정 연결"/><GuardianAccountLink key={scope} org={route.org} version={version}/><AcademicRequestsSettings key={scope + '/requests'} org={route.org} version={version}/></div>;
  if (route.section !== 'billing') return <IntegrationDirectory {...{ scope, prefix, version, route, animateSplit }} />;
  return <BillingSettings prefix={prefix} version={version} />;
}

function BillingSettings({ prefix, version }: { prefix: string; version: string }) {
  const resource = useResource<Settings>(prefix + '/billing/methods', version);
  const data = resource.data;
  const merchant = data?.merchants?.find((m) => m.value === data.merchant);
  return (
    <div className="school-page academy-settings overview-page">
      <PageHeading title="결제·수납" />
      <div className="settings-body">
        <p className="settings-lead">
          이 학원에서 사용할 수납 수단, 계좌 안내 정보, 한 건 대납 허용 여부를 설정합니다.
        </p>
        <CollectionSettingsForm inline prefix={prefix} version={version} />
        {data && !merchant && (
          <SettingsSection
            title="토스 시험 상점 연결 방법"
            description="학원별 시험 결제로 전환하려면 먼저 외부 서비스 연동에서 API 키를 등록하세요."
          >
            <div className="connection-guide">
              <ol>
                <li>
                  토스 개발자센터에서 상점을 선택하고 테스트 탭의 API 개별 연동 키를 확인하세요.
                </li>
                <li>
                  ‘외부 서비스 연동 → 토스페이먼츠 → 상점 등록’에서 상점 이름과 클라이언트 키, 시크릿
                  키를 저장하세요. 웹훅을 받으려면 보안 키도 입력하세요.
                </li>
                <li>
                  위 ‘토스 시험 상점’에서 등록한 상점을 선택하고 저장하면 이 학원의 청구·수납이 시험
                  환경으로 전환됩니다.
                </li>
              </ol>
              <a
                href="https://developers.tosspayments.com/my/api-keys"
                target="_blank"
                rel="noreferrer"
              >
                토스 개발자센터 열기 <ExternalLink size={14} aria-hidden />
              </a>
            </div>
          </SettingsSection>
        )}
      </div>
    </div>
  );
}
